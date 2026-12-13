import { createHash, randomBytes } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

import { PASSWORD_POLICY } from "@/lib/auth/constants";

/**
 * Account invitations. An administrator invites an employee by email:
 * - If no account exists for that email, the administrator creates one with NO
 *   password. The employee sets their own password when they open the link.
 * - If an account already exists, it is used as-is.
 * Sign-up stays disabled. Only the invitation link lets someone join.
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
      select: { id: true, firstName: true, lastName: true, membershipId: true, archivedAt: true },
    });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
    if (employee.archivedAt) throw new AppError("CONFLICT", "Archived employees cannot be changed.");
    if (employee.membershipId) throw new AppError("CONFLICT", "This employee already has a linked account.");

    // Use the existing account for this email, or create one with no password yet.
    let user = await scoped.user.findUnique({
      where: { email: input.email },
      select: { id: true, status: true, deletedAt: true },
    });
    if (user && (user.deletedAt || user.status !== "ACTIVE")) {
      throw new AppError("CONFLICT", "An account with this email exists but is not active.");
    }
    if (!user) {
      const created = await scoped.user.create({
        data: {
          name: `${employee.firstName} ${employee.lastName}`.trim(),
          email: input.email,
          emailVerified: false,
        },
        select: { id: true, status: true, deletedAt: true },
      });
      // No password: the employee sets one through the invitation link.
      await scoped.account.create({
        data: { userId: created.id, accountId: created.id, providerId: "credential", password: null },
      });
      user = created;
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

// ---------------------------------------------------------------------------
// Invitation page support
// ---------------------------------------------------------------------------

const passwordSchema = z.object({
  password: z
    .string()
    .min(PASSWORD_POLICY.minLength, `Use at least ${PASSWORD_POLICY.minLength} characters.`)
    .max(PASSWORD_POLICY.maxLength),
});

const STATE_MESSAGE: Record<string, string> = {
  invalid: "This invitation link is not valid.",
  used: "This invitation has already been used.",
  revoked: "This invitation was cancelled. Ask your administrator for a new one.",
  expired: "This invitation has expired. Ask your administrator for a new one.",
};

export type InvitationState =
  | { state: "invalid" | "used" | "revoked" | "expired" }
  | { state: "valid"; email: string; organizationName: string; needsPassword: boolean };

/** Read-only check used by the invitation page. Does not change anything. */
export async function inspectInvitation(db: PrismaClient, token: string): Promise<InvitationState> {
  const invitation = await db.employeeInvitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      email: true,
      acceptedAt: true,
      revokedAt: true,
      expiresAt: true,
      organization: { select: { name: true } },
    },
  });
  if (!invitation) return { state: "invalid" };
  if (invitation.acceptedAt) return { state: "used" };
  if (invitation.revokedAt) return { state: "revoked" };
  if (invitation.expiresAt.getTime() < Date.now()) return { state: "expired" };

  const user = await db.user.findUnique({ where: { email: invitation.email }, select: { id: true } });
  const account = user
    ? await db.account.findFirst({
        where: { userId: user.id, providerId: "credential" },
        select: { password: true },
      })
    : null;
  return {
    state: "valid",
    email: invitation.email,
    organizationName: invitation.organization.name,
    needsPassword: !account?.password,
  };
}

/**
 * Sets the password on an account that has none yet. Only the invitation holder
 * can do this, and only while the account has no password, so nobody can
 * overwrite an existing password through a link.
 */
export async function setInvitationPassword(
  db: PrismaClient,
  token: string,
  rawInput: unknown,
): Promise<void> {
  const input = parseOrThrow(passwordSchema, rawInput);
  const state = await inspectInvitation(db, token);
  if (state.state !== "valid")
    throw new AppError("CONFLICT", STATE_MESSAGE[state.state] ?? "This invitation is not valid.");
  if (!state.needsPassword) {
    throw new AppError("CONFLICT", "This account already has a password. Sign in to accept the invitation.");
  }

  const user = await db.user.findUniqueOrThrow({ where: { email: state.email }, select: { id: true } });
  const hash = await hashPassword(input.password);
  const account = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential" },
    select: { id: true, password: true },
  });
  if (account) {
    if (account.password)
      throw new AppError("CONFLICT", "This account already has a password. Sign in instead.");
    await db.account.update({ where: { id: account.id }, data: { password: hash } });
  } else {
    await db.account.create({
      data: { userId: user.id, accountId: user.id, providerId: "credential", password: hash },
    });
  }
}
