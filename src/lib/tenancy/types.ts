/**
 * Tenancy boundary types.
 *
 * A `TenantContext` is the only thing tenant-scoped services accept as proof
 * of which organization they act for. It is built on the server by resolving
 * the organization (e.g. from the URL slug) AND verifying that the
 * authenticated user holds an active membership in it. An organization id
 * received from the browser is never trusted on its own.
 *
 * See docs/architecture/MULTI_TENANCY.md for the enforcement design.
 */
export interface TenantContext {
  organizationId: string;
  organizationSlug: string;
  userId: string;
  membershipId: string;
  /** Organization-scoped roles of this user in this organization only. */
  roles: readonly string[];
  /** Effective permission keys resolved from those roles. */
  permissions: ReadonlySet<string>;
}
