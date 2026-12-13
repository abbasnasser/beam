import type { AuthenticatedUser } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import type { TenantContext } from "@/lib/tenancy/types";

import type { OrganizationPermission, PlatformPermission } from "./catalog";

/**
 * Centralized permission checks. Always evaluated on the server; the UI may
 * use the `has*` helpers to hide controls, but every action re-checks with
 * the `assert*` helpers.
 */

export function hasPlatformPermission(user: AuthenticatedUser, permission: PlatformPermission): boolean {
  return user.platformPermissions.has(permission);
}

export function assertPlatformPermission(user: AuthenticatedUser, permission: PlatformPermission): void {
  if (!hasPlatformPermission(user, permission)) {
    throw new AppError("FORBIDDEN", "You do not have permission to perform this action.");
  }
}

export function hasTenantPermission(ctx: TenantContext, permission: OrganizationPermission): boolean {
  return ctx.permissions.has(permission);
}

export function assertTenantPermission(ctx: TenantContext, permission: OrganizationPermission): void {
  if (!hasTenantPermission(ctx, permission)) {
    throw new AppError("FORBIDDEN", "You do not have permission to perform this action.");
  }
}
