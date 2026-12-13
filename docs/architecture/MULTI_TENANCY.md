# Multi-tenancy

Status: **application-level isolation implemented (Phase 1)**: tenant
resolution (`src/lib/tenancy/resolve.ts`), tenant-scoped data access
(`tenantDb`), server-side permission checks, and tests for each rule in
`tests/integration` and `tests/e2e`. PostgreSQL RLS policies are still to
come; `withTenantTransaction` already sets the setting they will read.

## Tenant isolation requirements

1. Every tenant-owned record carries an `organization_id`.
2. No request can read or change another organization's data, whether through
   the UI, a server action, a route handler, a background job or a manually
   constructed HTTP request.
3. An organization id (or slug) supplied by the browser is only a _hint_. The
   server resolves the organization and then verifies that the authenticated
   user holds an **active membership** in it before building a tenant context.
4. Platform operators do not automatically see organization business data.
   Any support access must be explicit, time-bound and audited.
5. Isolation is defended in depth: application-level scoping first, PostgreSQL
   Row-Level Security as a second line where appropriate.

## Planned database architecture

Shared PostgreSQL database and schema; tenant identifier column on every
tenant-owned table; composite indexes that lead with `organization_id`;
foreign keys that include `organization_id` where cross-tenant references must
be impossible; RLS policies on the most sensitive tables (workforce, attendance,
compensation, payroll).

## User membership model

- A **user** is a login identity (email, credentials, sessions). It is global
  to the platform.
- An **employee** is a workforce record inside one organization. It is not a
  login account. An employee may optionally be linked to a user so they can
  use the employee portal.
- A **membership** links a user to an organization with a status
  (invited / active / suspended). A user may have memberships in many
  organizations, with different roles in each.
- The active organization for a request comes from the URL
  (e.g. `/workspace/<organization-slug>/...`), never from a mutable
  "current organization" stored only on the client.

## Platform and organization roles

| Scope        | Examples (final list defined in the RBAC phase) | Granted via          |
| ------------ | ----------------------------------------------- | -------------------- |
| Platform     | platform owner, platform support                | user ↔ platform role |
| Organization | organization admin, manager, employee           | membership ↔ role    |

- Roles map to permissions named `<resource>:<action>`
  (`src/lib/permissions/types.ts`).
- Platform and organization permissions are distinct namespaces; holding one
  never implies the other.
- Permission checks are centralized (`src/lib/permissions`, module
  `policies.ts`) and always run on the server.

## Tenant-scoped services

```ts
// Shape only; implemented in the multi-tenancy phase.
async function listDepartments(ctx: TenantContext, input: ListInput) {
  assertPermission(ctx, "departments:read");
  return departmentRepository.list(ctx.organizationId, input);
}
```

- `TenantContext` (`src/lib/tenancy/types.ts`) is constructed in exactly one
  place, `resolveTenantContext(slug)`, which loads the session, resolves the
  organization and verifies the membership and its status.
- Services accept a `TenantContext`, never a raw `organizationId` argument
  from a caller.
- Repositories add `where: { organizationId: ctx.organizationId }` to every
  query and include `organizationId` in every insert. A lint rule or Prisma
  client extension will flag queries on tenant-owned models without it.
- Unique constraints on tenant data are composite
  (`@@unique([organizationId, code])`), so values only need to be unique per
  organization.

## PostgreSQL Row-Level Security considerations

RLS lets PostgreSQL itself reject rows from other tenants even if application
code forgets a filter. With Prisma this needs care:

### How the tenant is passed to PostgreSQL

Policies read a per-transaction setting, e.g.

```sql
CREATE POLICY tenant_isolation ON employees
  USING (organization_id = current_setting('app.current_organization_id')::uuid);
```

and each tenant-scoped unit of work runs inside a transaction that first
executes:

```sql
SELECT set_config('app.current_organization_id', $1, true); -- true = local to this transaction
```

### Prisma transactions

- Prisma issues each top-level query on whichever pooled connection is free,
  so a session-level `SET` would leak between requests. The setting must be
  **transaction-local** (`set_config(..., true)` / `SET LOCAL`) and every
  tenant query must run in the **same interactive transaction**
  (`db.$transaction(async (tx) => { await tx.$executeRaw`select set_config(...)`; ... })`).
- A Prisma client extension can wrap tenant-scoped operations so that each
  call runs `set_config` and the query in one transaction automatically. This
  adds a round-trip per operation; batching related work into one service-level
  transaction keeps the overhead low.
- Interactive transactions hold a connection for their duration: keep them
  short and never await external I/O (email, HTTP) inside them.

### Connection pooling

- With the `pg` driver adapter, Prisma uses a node-postgres pool. Transaction-
  local settings are safe with it; session-level settings are not.
- With **PgBouncer in transaction mode** (or a managed pooler), session state
  is not preserved between transactions, which is exactly why only
  transaction-local settings may be used. Prepared statements may also need to
  be disabled depending on the pooler.
- Migrations and admin scripts must use a direct (non-pooled) connection.

### Database roles

- The application must connect as a role that is **not** the table owner and
  does **not** have `BYPASSRLS`; owners and superusers bypass RLS by default
  (use `ALTER TABLE ... FORCE ROW LEVEL SECURITY` as an extra guard).
- Migrations run as a separate owner role.
- Platform-level jobs that legitimately span tenants (billing, provisioning)
  use a dedicated role or an explicit policy branch, and are audited.

### Trade-offs

- RLS adds per-query policy evaluation; indexes leading with `organization_id`
  keep it cheap.
- Policies are SQL in migrations, outside the Prisma schema; they must be
  reviewed and tested like code (integration tests that try cross-tenant reads
  with the app role).
- RLS is a safety net, not a replacement for application scoping and
  permission checks, which are still needed for role-level rules.

## Security risks and mitigations

| Risk                                            | Mitigation                                                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Client sends another organization's id          | Server resolves org from slug and verifies active membership; ids from input never trusted.                                         |
| Developer forgets an `organizationId` filter    | Services require `TenantContext`; repository helpers add the filter; RLS as second line; integration tests for cross-tenant access. |
| IDOR via guessable ids                          | UUID keys **and** tenant-scoped lookups (`findFirst({ where: { id, organizationId } })`).                                           |
| Session setting leaks across pooled connections | Only transaction-local `set_config`; no session-level `SET`.                                                                        |
| App role bypasses RLS                           | App connects as non-owner without `BYPASSRLS`; `FORCE ROW LEVEL SECURITY`.                                                          |
| Suspended member keeps access                   | Membership status checked on every tenant context resolution; sessions revocable.                                                   |
| Platform operator browses tenant data           | Platform roles carry no tenant permissions; explicit audited support access only.                                                   |
| Cached data served to the wrong tenant          | No shared caching of tenant data without the organization id in the cache key; session-derived data uses private caching.           |
| Data leaks in errors and logs                   | Generic client errors; structured logs with redaction; no personal data in log messages.                                            |
| Cross-tenant joins through foreign keys         | Composite foreign keys including `organization_id` for tenant-owned relations.                                                      |
