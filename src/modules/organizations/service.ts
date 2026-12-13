import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { AuthenticatedUser, RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertPlatformPermission, assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import { updateOrganizationSettingsSchema } from "./schemas";

// ---------------------------------------------------------------------------
// Platform-scope operations (Super Admin). Never called with a TenantContext.
// ---------------------------------------------------------------------------

export async function listOrganizations(db: PrismaClient, actor: AuthenticatedUser) {
  assertPlatformPermission(actor, PERMISSIONS.ORGANIZATIONS_READ);
  return db.organization.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      createdAt: true,
      _count: { select: { memberships: { where: { deletedAt: null } } } },
    },
  });
}

export async function getPlatformSummary(db: PrismaClient, actor: AuthenticatedUser) {
  assertPlatformPermission(actor, PERMISSIONS.ACCESS);
  const [organizations, activeOrganizations, users] = await Promise.all([
    db.organization.count({ where: { deletedAt: null } }),
    db.organization.count({ where: { deletedAt: null, status: "ACTIVE" } }),
    db.user.count({ where: { deletedAt: null } }),
  ]);
  return { organizations, activeOrganizations, users };
}

// ---------------------------------------------------------------------------
// Tenant-scope operations. Always receive a TenantContext; queries go through
// tenantDb so they cannot leave the caller's organization.
// ---------------------------------------------------------------------------

export async function getOrganizationSettings(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.SETTINGS_READ);
  const settings = await tenantDb(db, ctx).organizationSettings.findFirst({
    select: { timezone: true, locale: true, currency: true, weekStartsOn: true, updatedAt: true },
  });
  if (!settings) {
    throw new AppError("NOT_FOUND", "Organization settings not found.");
  }
  return settings;
}

export async function updateOrganizationSettings(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  requestMeta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE);
  const input = parseOrThrow(updateOrganizationSettingsSchema, rawInput);

  // Extensions carry into interactive transactions of the extended client.
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.organizationSettings.findFirst({
      select: { id: true, timezone: true, locale: true, currency: true, weekStartsOn: true },
    });
    if (!before) {
      throw new AppError("NOT_FOUND", "Organization settings not found.");
    }
    const updated = await scoped.organizationSettings.update({
      where: { id: before.id },
      data: input,
      select: { timezone: true, locale: true, currency: true, weekStartsOn: true, updatedAt: true },
    });
    await recordAudit(scoped, {
      action: "organization.settings_updated",
      entityType: "organization_settings",
      entityId: before.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {
        before: {
          timezone: before.timezone,
          locale: before.locale,
          currency: before.currency,
          weekStartsOn: before.weekStartsOn,
        },
        after: input,
      },
      ipAddress: requestMeta?.ipAddress,
      userAgent: requestMeta?.userAgent,
    });
    return updated;
  });
}
