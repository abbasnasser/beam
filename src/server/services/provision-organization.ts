import { hashPassword } from "better-auth/crypto";

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { AuthenticatedUser, RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { logger } from "@/lib/logging";
import { assertPlatformPermission, PERMISSIONS, SYSTEM_ROLES } from "@/lib/permissions";
import { parseOrThrow } from "@/lib/validation";
import { provisionOrganizationSchema } from "@/modules/organizations/schemas";
import { findAvailableSlug, slugify } from "@/modules/organizations/slug";

export interface ProvisionOrganizationResult {
  organizationId: string;
  slug: string;
  adminUserId: string;
  /** True when the administrator already had a ShiftPay account (it was linked, not created). */
  adminAccountExisted: boolean;
}

export interface ProvisionOrganizationDeps {
  db: PrismaClient;
  requestMeta?: RequestMeta;
}

/**
 * Super Admin workflow: provision a new organization workspace.
 *
 * In ONE database transaction:
 *   1. create the organization;
 *   2. generate/validate a unique slug;
 *   3. create (or link) the initial administrator account;
 *   4. assign the ORG_ADMIN role, scoped to this organization only;
 *   5. create the user-organization membership;
 *   6. initialize default organization settings;
 *   7. record the action in the audit log.
 * Any failure rolls everything back, so no partially provisioned
 * organization can exist.
 *
 * The admin receives full permissions inside this organization only: the
 * role assignment carries organization_id/membership_id, and tenant
 * resolution only ever reads assignments for the resolved organization.
 */
export async function provisionOrganization(
  actor: AuthenticatedUser,
  rawInput: unknown,
  { db, requestMeta }: ProvisionOrganizationDeps,
): Promise<ProvisionOrganizationResult> {
  assertPlatformPermission(actor, PERMISSIONS.ORGANIZATIONS_CREATE);
  const input = parseOrThrow(provisionOrganizationSchema, rawInput);

  // Hash outside the transaction: it is CPU-heavy and must not hold a connection.
  const existingAdmin = await db.user.findUnique({
    where: { email: input.admin.email },
    select: { id: true, status: true, deletedAt: true },
  });
  if (existingAdmin && (existingAdmin.deletedAt || existingAdmin.status !== "ACTIVE")) {
    throw new AppError("CONFLICT", "An account with this email exists but is not active.", {
      details: { fieldErrors: { "admin.email": ["This account is not active."] } },
    });
  }
  if (!existingAdmin && !input.admin.password) {
    throw new AppError("VALIDATION_ERROR", "Set an initial password for the new administrator.", {
      details: { fieldErrors: { "admin.password": ["Required for a new account."] } },
    });
  }
  const passwordHash =
    !existingAdmin && input.admin.password ? await hashPassword(input.admin.password) : null;

  try {
    const result = await db.$transaction(
      async (tx) => {
        // 2. Unique slug.
        const isTaken = async (slug: string) =>
          (await tx.organization.findUnique({ where: { slug }, select: { id: true } })) !== null;
        let slug: string;
        if (input.slug) {
          if (await isTaken(input.slug)) {
            throw new AppError("CONFLICT", "This slug is already in use.", {
              details: { fieldErrors: { slug: ["Already in use."] } },
            });
          }
          slug = input.slug;
        } else {
          const available = await findAvailableSlug(slugify(input.name), isTaken);
          if (!available) {
            throw new AppError("CONFLICT", "Could not generate a unique slug. Enter one manually.", {
              details: { fieldErrors: { slug: ["Enter a slug."] } },
            });
          }
          slug = available;
        }

        // 1. Organization.
        const organization = await tx.organization.create({
          data: { name: input.name, slug },
          select: { id: true, slug: true },
        });

        // 3. Administrator account (created, or an existing active account linked).
        let adminUserId: string;
        if (existingAdmin) {
          adminUserId = existingAdmin.id;
        } else {
          const user = await tx.user.create({
            data: { name: input.admin.name, email: input.admin.email, emailVerified: false },
            select: { id: true },
          });
          await tx.account.create({
            data: {
              userId: user.id,
              accountId: user.id,
              providerId: "credential",
              password: passwordHash,
            },
          });
          adminUserId = user.id;
        }

        // 5. Membership.
        const membership = await tx.organizationMembership.create({
          data: {
            organizationId: organization.id,
            userId: adminUserId,
            status: "ACTIVE",
            joinedAt: new Date(),
          },
          select: { id: true },
        });

        // 4. ORG_ADMIN role, scoped to this organization.
        const orgAdminRole = await tx.role.findFirst({
          where: { key: SYSTEM_ROLES.ORG_ADMIN, scope: "ORGANIZATION", organizationId: null, isSystem: true },
          select: { id: true },
        });
        if (!orgAdminRole) {
          throw new AppError("INTERNAL_ERROR", "System roles are missing. Run the database seed.");
        }
        await tx.userRole.create({
          data: {
            userId: adminUserId,
            roleId: orgAdminRole.id,
            organizationId: organization.id,
            membershipId: membership.id,
          },
        });

        // 6. Default settings.
        await tx.organizationSettings.create({
          data: { organizationId: organization.id, timezone: input.timezone },
        });

        // 7. Audit.
        await recordAudit(tx, {
          action: "organization.provisioned",
          entityType: "organization",
          entityId: organization.id,
          organizationId: organization.id,
          actorUserId: actor.userId,
          metadata: {
            slug,
            name: input.name,
            adminUserId,
            adminAccountExisted: Boolean(existingAdmin),
          },
          ipAddress: requestMeta?.ipAddress,
          userAgent: requestMeta?.userAgent,
        });

        return {
          organizationId: organization.id,
          slug: organization.slug,
          adminUserId,
          adminAccountExisted: Boolean(existingAdmin),
        };
      },
      { timeout: 15_000 },
    );

    logger.info("Organization provisioned", {
      organizationId: result.organizationId,
      actorUserId: actor.userId,
    });
    return result;
  } catch (error) {
    // A concurrent request may win a unique index race (slug or email).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError("CONFLICT", "The slug or administrator email was just taken. Try again.", {
        cause: error,
      });
    }
    throw error;
  }
}
