# ShiftPay Phase 1 report: foundation and multi-tenant architecture

Date: 2026-12-13 · Repository: `C:\Users\abbas\Desktop\Beam` → `github.com/abbasnasser/beam` (`master`)

## Summary

Phase 1 adds the secure base the business modules will sit on:

- Prisma schema and migration for users, auth tables, organizations, memberships, roles, permissions, role permissions, user roles, organization settings and the audit log.
- Better Auth for login, logout, sessions, password hashing, password reset and rate limiting.
- Central tenant resolution, tenant-scoped database access and server-side RBAC.
- An organization provisioning workflow that runs as one transaction and is audited.
- A login page, Super Admin shell and organization workspace shell.
- A seed script, documentation, 15 service-level acceptance tests and 12 HTTP-level acceptance tests. **All tests pass.**

Not built, as instructed: attendance, scheduling, payroll, employees, departments.

## 1. Project structure (new or changed in Phase 1)

```
prisma/
  schema.prisma                         11 models, 4 enums
  migrations/20261213100000_phase1_identity_tenancy_rbac/migration.sql
  seed.ts                               permissions, system roles, optional first Super Admin
src/
  proxy.ts                              optimistic redirect to /login (Next 16 "middleware")
  app/
    (auth)/login | forgot-password | reset-password
    workspaces/                         post-login workspace picker
    platform/                           layout (platform:access), overview, organizations, organizations/new (+ server action)
    workspace/[orgSlug]/                layout (tenant + membership), overview, members, settings (+ server action)
    api/auth/[...all]                   Better Auth endpoints
    api/platform/organizations          GET list, POST provision
    api/workspaces/[orgSlug]/members    GET
    api/workspaces/[orgSlug]/settings   GET, PATCH
  lib/
    auth/        auth.ts, session.ts (data access layer), principal.ts, client.ts, constants.ts, types.ts
    tenancy/     resolve.ts, scoped-db.ts (tenantDb, withTenantTransaction), server.ts, types.ts
    permissions/ catalog.ts (single source of truth), check.ts
    audit/       recordAudit
    security/    origin.ts (CSRF origin check, JSON parsing)
  modules/
    organizations/  schemas.ts, slug.ts, service.ts
    identity/       service.ts (workspaces, members)
  server/services/provision-organization.ts
  components/navigation/  user-menu, workspace-switcher (+ permission-filtered sidebar)
  components/shared/      access-denied, status-badge, form-field
tests/
  integration/phase1-acceptance.test.ts
  e2e/http-authorization.test.ts
  support/                fixtures, test database, global setups
docs/
  architecture/AUTHENTICATION.md (new), MULTI_TENANCY.md, TECH_STACK.md, IMPLEMENTATION_ROADMAP.md (updated)
  database/SCHEMA.md (new)
  decisions/0002-authentication-approach.md (now Accepted)
```

## 2. Prisma schema

| Model                                     | Purpose                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| User                                      | Login identity, global; status ACTIVE/SUSPENDED/DEACTIVATED; soft delete. Not an employee.             |
| Session, Account, Verification, RateLimit | Better Auth tables (DB sessions, scrypt credential hashes, reset tokens, rate-limit counters).         |
| Organization                              | Tenant; unique slug with format CHECK; status; soft delete.                                            |
| OrganizationSettings                      | One row per org: timezone, locale, currency, week start.                                               |
| OrganizationMembership                    | User ↔ org, status INVITED/ACTIVE/SUSPENDED, unique per pair, soft delete.                             |
| Role                                      | PLATFORM or ORGANIZATION scope; system roles SUPER_ADMIN, ORG_ADMIN, STAFF.                            |
| Permission, RolePermission                | `<resource>:<action>` catalogue and role mapping.                                                      |
| UserRole                                  | Platform assignment (no org) or org assignment tied to a membership (CHECK enforces one or the other). |
| AuditLog                                  | Append-only (trigger blocks UPDATE/DELETE).                                                            |

All keys are UUIDs, with foreign keys, unique constraints, indexes that lead with the tenant key, timestamps, and soft delete where history matters. Hand-written SQL adds CHECK constraints, `NULLS NOT DISTINCT` unique indexes and the audit trigger. Every model, plus the deletion and retention policy, is documented in `docs/database/SCHEMA.md`.

## 3. Migration

`prisma/migrations/20261213100000_phase1_identity_tenancy_rbac/migration.sql`. It is applied to the test database `shiftpay_test`.
**Not yet applied to your dev database `shiftpay`.** A `prisma migrate dev` you started at 11:23 was still waiting at a prompt and holding the migration lock. Once you cancel it, run:

```bash
npm run db:deploy
npm run db:seed
```

## 4. Seed data

`npm run db:seed` is idempotent. It syncs 12 permissions and the 3 system roles. If you set the `SEED_SUPER_ADMIN_*` variables in `.env`, it also creates the first Super Admin. No credentials are hard-coded and no demo data is created.

## 5. Authentication

Better Auth 1.7.30 (ADR 0002 is now Accepted):

- Email/password sign-in with scrypt hashes. Sign-up is disabled.
- Database sessions lasting 7 days. The cookie is HttpOnly and SameSite=Lax, and Secure on HTTPS.
- Suspended, deactivated or deleted accounts cannot sign in, and are rejected on every request.
- Password reset links expire after 1 hour and revoke all sessions. The email transport is still to be added; in development the link goes to the log.
- Rate limits, stored in the database: sign-in 5 per minute, reset request 3 per 15 minutes, reset 5 per 15 minutes.
- CSRF protection: Better Auth checks the origin of auth requests, Next.js checks it for Server Actions, and our state-changing route handlers call `assertSameOrigin`.
- Sign-ins are recorded in the audit log, and `last_login_at` is updated.

## 6. Organization provisioning

`provisionOrganization` (`src/server/services/provision-organization.ts`) is available from the UI form, a Server Action and `POST /api/platform/organizations`.

1. It checks `platform.organizations:create` and validates the input with Zod.
2. In **one transaction** it:
   - generates or validates a unique slug (reserved words are rejected);
   - creates the organization;
   - creates the admin account, or links an existing active one;
   - creates the membership;
   - assigns ORG_ADMIN, scoped to that membership;
   - creates the default settings;
   - writes the audit entry.
3. Unique-index races come back as a clean 409 conflict.

## 7. RBAC

- The catalogue lives in `src/lib/permissions/catalog.ts`, and the seed syncs it into the database.
- Platform permissions come from platform `UserRole`s. Organization permissions come only from role assignments on the resolved membership, and platform-scoped permissions are filtered out of tenant contexts.
- `assertPlatformPermission` and `assertTenantPermission` run inside services, so every entry point is covered: page, Server Action and API.
- The UI hides navigation links the user can't use. This is cosmetic only.

## 8. Super Admin interface

- `/platform` shows live counts.
- `/platform/organizations` is a table of every workspace.
- `/platform/organizations/new` is the provisioning form, with field-level errors.

The area has its own navigation and user menu. Signed-in users without `platform:access` see an access-denied state.

## 9. Organization Admin interface

- `/workspaces` is a picker. It redirects straight in when the user has only one destination.
- `/workspace/<slug>` shows an overview with your role and the member count.
- `/workspace/<slug>/members` and `/workspace/<slug>/settings` (editable, and audited) are the admin pages.
- The workspace switcher only lists organizations you are a member of.
- Non-members get a 404. Members without permission get an access-denied page and the menu items are hidden.
- Layouts are responsive, with a mobile slide-over menu, and include loading, empty and error states.

## 10. Documentation

`README.md` covers environment, database, authentication setup and test commands. The rest is in `docs/architecture/AUTHENTICATION.md`, `docs/database/SCHEMA.md`, and the updated `MULTI_TENANCY.md`, `TECH_STACK.md`, `IMPLEMENTATION_ROADMAP.md` and ADR 0002.

## Acceptance tests

Integration tests run against the real PostgreSQL database `shiftpay_test`. The setup creates that database if it is missing, then migrates and seeds it. It never resets data.

| Scenario                                                     | Service-level test                                                                | HTTP-level test                                                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Super Admin can create an organization                       | ✓ checks every created row and the audit entry                                    | ✓ 201 from the app's own origin                                  |
| First user automatically becomes ORG_ADMIN                   | ✓ role and all 8 org permissions                                                  | —                                                                |
| Organization Admin can access their own workspace            | ✓ members and settings read/update                                                | ✓ 200                                                            |
| Organization Admin cannot access another organization's data | ✓ resolve fails; a query naming org B returns nothing; writes are forced to org A | ✓ 404 on GET and PATCH                                           |
| Staff without permissions cannot access admin functions      | ✓ FORBIDDEN on members, settings, provisioning                                    | ✓ 403                                                            |
| Server-side auth works for hand-built requests               | ✓ forged permissions can't reach other tenants                                    | ✓ 401 anonymous, 403 org admin → platform, 403 cross-origin POST |
| Invalid organization membership is rejected                  | ✓ suspended/invited membership, suspended org, suspended user, bad slug           | ✓ suspended account sign-in → 403                                |
| Transactions prevent partially provisioned organizations     | ✓ failure at the last step leaves no org and no user                              | —                                                                |

Also covered:

- A Super Admin has no implicit workspace access (both test levels).
- The audit log can't be changed or deleted.
- Slugs are unique and reserved slugs are rejected.
- Existing accounts are linked, not duplicated.
- The session cookie has the right flags, and sign-up is refused.
- Sign-in is rate limited (429).
- Validation errors are field-level and carry no internal detail.

## Results

| Check                                             | Result                                                          |
| ------------------------------------------------- | --------------------------------------------------------------- |
| `npm run typecheck`                               | Passed                                                          |
| `npm run lint`                                    | Passed, 0 problems                                              |
| `npm run format:check`                            | Passed                                                          |
| `npm test` (unit)                                 | 6 / 6 passed                                                    |
| `npm run test:integration`                        | 15 / 15 passed                                                  |
| `npm run build`                                   | Passed                                                          |
| `npm run test:e2e` (against the production build) | 12 / 12 passed                                                  |
| `npm run db:check` (dev database)                 | Passed                                                          |
| Migration on the dev database                     | **Not applied yet** (blocked by your open `migrate dev` prompt) |

## Decisions worth knowing

- **Better Auth handles authentication only.** Tenancy, memberships and RBAC are our own tables, so RLS and authorization stay under our control.
- **The initial admin password is set by the Super Admin** in the provisioning form, because invitations and email aren't built yet. The admin can change it with "Forgot password" once email is configured. Invitations (membership status `INVITED`) are the planned replacement.
- **Non-member access returns 404, not 403,** so it isn't possible to find out which organizations exist.
- **`tenantDb` ANDs the tenant filter** rather than overwriting it. The tests caught the first version silently rewriting a cross-tenant filter.
- **Tests never reset a database.** Prisma's CLI refuses `migrate reset` from an AI agent without your explicit consent, and a non-destructive setup is safer anyway.

## Outstanding issues

1. Apply the migration and seed to the dev database (two commands in section 3), then fill `SEED_SUPER_ADMIN_*` to get a first login.
2. There is no email transport, so password-reset links only appear in the dev server log.
3. RLS policies are not enabled yet. The plumbing exists, but your dev database user `admin` is a superuser, which bypasses RLS. A dedicated non-owner app role is needed first.
4. In production the rate limiter trusts `x-forwarded-for`. Deploy behind a proxy that overwrites that header (see AUTHENTICATION.md).
5. `npm audit` still shows the high-severity `effect` advisory from the Prisma CLI (dev tool only).
6. Vite prints a harmless warning about the Vitest config loader. Tests pass regardless.
