# ADR 0002: Authentication approach

- Status: Proposed (to be confirmed at the start of the authentication phase)
- Date: 2026-12-13

## Requirements

Secure email/password login and logout, strong password hashing, password
reset, invitation acceptance, server-side session management with revocation,
users belonging to several organizations, and separate platform-admin,
organization-admin and employee access. No public self-registration of
organizations. A login account is not an employee record.

## Options considered

| Option                            | Notes                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Better Auth** (1.7.x)           | Actively maintained, TypeScript-first, supports Next.js 16 and Prisma 7 (Prisma adapter). Email/password with secure hashing, database-backed sessions with revocation, password reset and email verification flows, built-in rate limiting, CSRF/origin checks. Plugins exist for organizations and admin, but they can be left out. |
| Auth.js / NextAuth                | v4 is maintenance-only and v5 never left beta; credentials login is intentionally limited and database sessions are not supported with the credentials provider. Poor fit.                                                                                                                                                            |
| Lucia                             | Deprecated as a library (now a learning resource).                                                                                                                                                                                                                                                                                    |
| Hosted IdP (Clerk, Auth0, WorkOS) | Fast to integrate and strong for enterprise SSO, but adds per-user cost, puts identity data with a third party and makes multi-organization membership modelling depend on the vendor. Good candidate later for enterprise SSO via SAML/OIDC alongside the core.                                                                      |
| Custom (iron-session + argon2)    | Full control, but we would own every security-sensitive flow (reset tokens, rate limiting, session rotation). Higher risk.                                                                                                                                                                                                            |

## Recommendation

Use **Better Auth** for authentication only: credentials, password hashing,
sessions, password reset and rate limiting, with its tables in our Prisma
schema. Keep **organizations, memberships, roles and permissions in
ShiftPay's own domain model** rather than Better Auth's organization plugin,
so tenancy, RBAC and RLS remain fully under our control and independent of
the auth library.

## Implications

- Adds `better-auth` as a dependency and auth tables (user, session, account,
  verification) to the schema in the authentication phase.
- Sessions are database-backed, so they can be revoked (e.g. when a member is
  suspended); session reads happen behind `<Suspense>` per Next.js Cache
  Components rules.
- Feature code depends on `src/lib/auth` (our own `AuthenticatedUser` type),
  not on Better Auth directly, so the library can be replaced.
- An email delivery provider is needed for password reset and invitations.
