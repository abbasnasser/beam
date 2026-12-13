# Authentication and authorization

Library: **Better Auth 1.7.30** (ADR 0002), used for authentication only.
Organizations, memberships, roles and permissions are ShiftPay's own models.

## Components

| Piece             | Location                                  | Role                                                                          |
| ----------------- | ----------------------------------------- | ----------------------------------------------------------------------------- |
| Auth instance     | `src/lib/auth/auth.ts`                    | Better Auth config (lazy, server-only)                                        |
| HTTP endpoints    | `src/app/api/auth/[...all]/route.ts`      | Sign-in, sign-out, session, password reset                                    |
| Data access layer | `src/lib/auth/session.ts`                 | `getCurrentUser`, `requireUser`, `requireApiUser`                             |
| Principal loader  | `src/lib/auth/principal.ts`               | Re-checks account status, loads platform roles/permissions                    |
| Browser client    | `src/lib/auth/client.ts`                  | `authClient.signIn.email`, `signOut`, `requestPasswordReset`, `resetPassword` |
| Proxy             | `src/proxy.ts`                            | Optimistic redirect to `/login` when no session cookie                        |
| Tenant resolution | `src/lib/tenancy/resolve.ts`, `server.ts` | Slug → organization + active membership → `TenantContext`                     |
| Permission checks | `src/lib/permissions/check.ts`            | `assertPlatformPermission`, `assertTenantPermission`                          |

## Flows

- **Sign in**: `/login` posts to `/api/auth/sign-in/email`. Better Auth
  verifies the scrypt hash, then a `session.create.before` hook refuses
  suspended, deactivated or deleted accounts (HTTP 403). On success it sets the
  `shiftpay.session_token` cookie, updates `last_login_at` and writes an
  `auth.signed_in` audit entry. Errors shown to users never reveal whether an
  email exists.
- **Sign out**: user menu → `/api/auth/sign-out` deletes the session row.
- **Password reset**: `/forgot-password` → `/api/auth/request-password-reset`
  (same response whether or not the account exists) → emailed link →
  `/reset-password?token=…` → `/api/auth/reset-password`. Tokens expire after
  one hour; all sessions are revoked on success.
  _No email transport is configured yet_: in development the link is written
  to the server log; in production nothing is sent until a provider is added
  in `sendResetPassword`.
- **Sign-up** is disabled. Accounts are created by provisioning (first org
  admin), by the seed (first Super Admin) and, later, by invitations.
- **Invitation acceptance** is designed for (membership status `INVITED`) and
  will be built in organization administration.

## Sessions and cookies

- Database sessions, 7-day expiry, refreshed at most daily.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Secure` whenever `APP_URL` is HTTPS,
  prefix `shiftpay`.
- Every request re-validates the session row **and** the user's status, so
  suspending a user takes effect immediately.

## CSRF

- Better Auth rejects auth requests whose `Origin` is not `APP_URL`.
- Server Actions: Next.js compares `Origin` with the host.
- ShiftPay route handlers that change state call `assertSameOrigin`
  (`src/lib/security/origin.ts`).
- `SameSite=Lax` cookies block most cross-site POSTs in the first place.

## Rate limiting

Stored in the `rate_limits` table, enabled in every environment:

| Endpoint                  | Limit                      |
| ------------------------- | -------------------------- |
| `/sign-in/email`          | 5 per minute per client IP |
| `/request-password-reset` | 3 per 15 minutes           |
| `/reset-password`         | 5 per 15 minutes           |
| Other auth endpoints      | 100 per minute             |

The client IP comes from `x-forwarded-for`. **In production, deploy behind a
proxy that overwrites this header** (or set `advanced.ipAddress.ipAddressHeaders`
to the header your platform sets, e.g. `cf-connecting-ip`); otherwise clients
can spoof it to evade the limit.

## Authorization model

1. `requireUser()` / `requireApiUser()` resolve the caller.
2. Platform pages and endpoints check platform permissions
   (`platform:access`, `platform.organizations:*`). Platform roles never grant
   workspace access.
3. Workspace pages and endpoints call `getTenantContext(slug)` /
   `requireApiTenantContext(slug)`. Missing organization, wrong slug, no
   membership, suspended membership or suspended organization all return the
   same 404.
4. Services assert the specific permission (`organization.members:read`, ...)
   and query through `tenantDb(ctx)`, which ANDs `organization_id` into every
   read/update/delete and forces it onto every insert.
5. The UI hides links the caller cannot use, but that is cosmetic only.

## Setup

1. Set `BETTER_AUTH_SECRET` (32+ random characters) and `APP_URL` in `.env`.
2. Run `npm run db:deploy` (or `db:migrate`) and `npm run db:seed`.
3. To create the first Super Admin, set `SEED_SUPER_ADMIN_EMAIL`,
   `SEED_SUPER_ADMIN_NAME` and `SEED_SUPER_ADMIN_PASSWORD` (12+ characters),
   run `npm run db:seed` again, then remove the password from `.env`.
4. Sign in at `/login`, open Platform admin → Organizations → New organization.
