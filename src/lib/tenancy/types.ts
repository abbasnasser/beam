/**
 * Tenancy boundary types.
 *
 * A `TenantContext` is the only thing tenant-scoped services accept as proof
 * of which organization they act for. It is built on the server by
 * `resolveTenantContext`, which resolves the organization from the URL slug
 * AND verifies that the authenticated user holds an active membership in it.
 * An organization id received from the browser is never trusted on its own.
 *
 * See docs/architecture/MULTI_TENANCY.md for the enforcement design.
 */
export interface TenantContext {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  userId: string;
  membershipId: string;
  /** Organization-scoped role keys of this user in this organization only. */
  roles: readonly string[];
  /** Effective organization permission keys resolved from those roles. */
  permissions: ReadonlySet<string>;
}
