import { createHash, randomBytes } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";
import { z } from "zod";

/**
 * Account invitations link an employee record to an EXISTING user account.
 * Sign-up is disabled, so administrators still create accounts; an invitation
 * only attaches one to a person.
 *
 * The token is random, stored as a SHA-256 hash, valid for 7 days and works once.
 * Accepting it requires a signed-in user whose email matches the invitation.
 */

const INVITE_DAYS = 7;

const emailInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
});

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createEmployeeInvitation(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
  meta?: RequestMeta,
): Promise<{ token: string; expiresAt: Date }> {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEE_ACCOUNTS_MANAGE);
  const input = parseOrThrow(emailInput, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await scoped.employee.findFirst({
      where: { id: employeeId },
      select: { id: true, membershipId: true, archivedAt: true },
    });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
    if (employee.archivedAt) throw new AppError("CONFLICT", "Archived employees cannot be changed.");
    if (employee.membershipId) throw new AppError("CONFLICT", "This employee already has a linked account.");

    // The account must already exist. Invitations never create users.
    const user = await db.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (!user) {
      throw new AppError(
        "VALIDATION_ERROR",
        "No account exists for this email. A platform administrator must create it first.",
      );
    }

    // Starting a new invitation cancels any still-open ones for this employee.
    await scoped.employeeInvitation.updateMany({
      where: { employeeId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    await scoped.employeeInvitation.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        email: input.email,
        tokenHash: hashToken(token),
        expiresAt,
        createdById: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.invitation_created",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { expiresAt: expiresAt.toISOString() },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return { token, expiresAt };
  });
}

/**
 * Accepts an invitation for the signed-in user. The token is the authority, so
 * this runs without a tenant context; every query is keyed to the
 * invitation's own organization.
 */
export async function acceptEmployeeInvitation(
  db: PrismaClient,
  userId: string,
  token: string,
  meta?: RequestMeta,
): Promise<{ organizationSlug: string }> {
  const tokenHash = hashToken(token);

  return db.$transaction(async (tx) => {
    const invitation = await tx.employeeInvitation.findUnique({ where: { tokenHash } });
    if (!invitation) throw new AppError("NOT_FOUND", "This invitation link is not valid.");
    if (invitation.acceptedAt) throw new AppError("CONFLICT", "This invitation has already been used.");
    if (invitation.revokedAt) throw new AppError("CONFLICT", "This invitation was cancelled.");
    if (invitation.expiresAt.getTime() < Date.now())
      throw new AppError("CONFLICT", "This invitation has expired.");

    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    if (user.email.toLowerCase() !== invitation.email) {
      throw new AppError("FORBIDDEN", "Sign in with the email address this invitation was sent to.");
    }

    const employee = await tx.employee.findFirst({
      where: { id: invitation.employeeId, organizationId: invitation.organizationId },
      select: { id: true, membershipId: true, archivedAt: true },
    });
    if (!employee || employee.archivedAt)
      throw new AppError("CONFLICT", "This employee record is no longer active.");
    if (employee.membershipId) throw new AppError("CONFLICT", "This employee already has a linked account.");

    // Reuse an existing membership in this organization, or create one.
    let membership = await tx.organizationMembership.findFirst({
      where: { organizationId: invitation.organizationId, userId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (membership?.status === "SUSPENDED") {
      throw new AppError("FORBIDDEN", "Your access to this workspace is suspended.");
    }
    if (!membership) {
      membership = await tx.organizationMembership.create({
        data: { organizationId: invitation.organizationId, userId, status: "ACTIVE", joinedAt: new Date() },
        select: { id: true, status: true },
      });
    } else if (membership.status !== "ACTIVE") {
      membership = await tx.organizationMembership.update({
        where: { id: membership.id },
        data: { status: "ACTIVE", joinedAt: new Date() },
        select: { id: true, status: true },
      });
    }

    // Everyone who joins through an invitation gets the STAFF system role.
    const alreadyHasRole = await tx.userRole.findFirst({
      where: { membershipId: membership.id },
      select: { id: true },
    });
    if (!alreadyHasRole) {
      const staffRole = await tx.role.findFirst({
        where: { key: "STAFF", isSystem: true },
        select: { id: true },
      });
      if (!staffRole)
        throw new AppError("INTERNAL_ERROR", "System roles are missing. Run the database seed.");
      await tx.userRole.create({
        data: {
          userId,
          roleId: staffRole.id,
          organizationId: invitation.organizationId,
          membershipId: membership.id,
        },
      });
    }

    await tx.employee.update({
      where: { id: employee.id },
      data: { membershipId: membership.id, portalAccessEnabled: true },
    });
    await tx.employeeInvitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
    await tx.employeeEvent.create({
      data: {
        organizationId: invitation.organizationId,
        employeeId: employee.id,
        type: "ACCOUNT_LINKED",
        effectiveAt: new Date(new Date().toISOString().slice(0, 10)),
        actorUserId: userId,
        metadata: { via: "invitation" },
      },
    });
    await recordAudit(tx, {
      action: "employee.invitation_accepted",
      entityType: "employee",
      entityId: employee.id,
      organizationId: invitation.organizationId,
      actorUserId: userId,
      metadata: { invitationId: invitation.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    const organization = await tx.organization.findUniqueOrThrow({
      where: { id: invitation.organizationId },
      select: { slug: true },
    });
    return { organizationSlug: organization.slug };
  });
}
