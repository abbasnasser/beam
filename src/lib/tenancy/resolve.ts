import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { slugSchema } from "@/lib/validation";

import type { TenantContext } from "./types";

/**
 * Centralized tenant resolution.
 *
 * Succeeds only when ALL of the following hold:
 * - the slug is well-formed and names an ACTIVE, non-deleted organization;
 * - the caller has a non-deleted membership in it with status ACTIVE.
 *
 * Every failure returns the same NOT_FOUND error so callers cannot probe
 * which organizations exist. Platform roles do NOT bypass this check: a
 * Super Admin without a membership gets no workspace access.
 */
export async function resolveTenantContext(
  db: PrismaClient,
  user: AuthenticatedUser,
  organizationSlug: string,
): Promise<TenantContext> {
  const notFound = () => new AppError("NOT_FOUND", "Workspace not found.");

  const slug = slugSchema.safeParse(organizationSlug);
  if (!slug.success) {
    throw notFound();
  }

  const membership = await db.organizationMembership.findFirst({
    where: {
      userId: user.userId,
      status: "ACTIVE",
      deletedAt: null,
      organization: { slug: slug.data, status: "ACTIVE", deletedAt: null },
    },
    select: {
      id: true,
      organization: { select: { id: true, slug: true, name: true } },
      userRoles: {
        where: { role: { scope: "ORGANIZATION" } },
        select: {
          role: {
            select: {
              key: true,
              rolePermissions: { select: { permission: { select: { key: true, scope: true } } } },
            },
          },
        },
      },
    },
  });

  if (!membership) {
    throw notFound();
  }

  const roles = membership.userRoles.map((assignment) => assignment.role.key);
  const permissions = new Set(
    membership.userRoles.flatMap((assignment) =>
      assignment.role.rolePermissions
        // Defence in depth: never let a platform permission leak into a tenant context.
        .filter((rolePermission) => rolePermission.permission.scope === "ORGANIZATION")
        .map((rolePermission) => rolePermission.permission.key),
    ),
  );

  return {
    organizationId: membership.organization.id,
    organizationSlug: membership.organization.slug,
    organizationName: membership.organization.name,
    userId: user.userId,
    membershipId: membership.id,
    roles,
    permissions,
  };
}
