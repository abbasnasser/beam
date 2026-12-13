import type { PrismaClient } from "@/generated/prisma/client";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";

/** Organizations the user can open (active membership in an active organization). */
export async function listUserWorkspaces(db: PrismaClient, userId: string) {
  const memberships = await db.organizationMembership.findMany({
    where: {
      userId,
      status: "ACTIVE",
      deletedAt: null,
      organization: { status: "ACTIVE", deletedAt: null },
    },
    orderBy: { organization: { name: "asc" } },
    select: {
      organization: { select: { slug: true, name: true } },
      userRoles: { select: { role: { select: { name: true } } } },
    },
  });
  return memberships.map((membership) => ({
    slug: membership.organization.slug,
    name: membership.organization.name,
    roles: membership.userRoles.map((assignment) => assignment.role.name),
  }));
}

/** Members of the caller's organization. Requires organization.members:read. */
export async function listMembers(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const memberships = await tenantDb(db, ctx).organizationMembership.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      joinedAt: true,
      user: { select: { id: true, name: true, email: true, status: true, lastLoginAt: true } },
      userRoles: { select: { role: { select: { key: true, name: true } } } },
    },
  });
  return memberships.map((membership) => ({
    membershipId: membership.id,
    status: membership.status,
    joinedAt: membership.joinedAt,
    user: membership.user,
    roles: membership.userRoles.map((assignment) => assignment.role),
  }));
}

export async function countMembers(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.MEMBERS_READ);
  return tenantDb(db, ctx).organizationMembership.count({ where: { deletedAt: null } });
}
