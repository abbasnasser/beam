# System overview

ShiftPay is a multi-tenant SaaS platform for workforce management, scheduling,
attendance and payroll. It is built as a **modular monolith**: one Next.js
application and one PostgreSQL database, internally divided into business
domain modules with explicit boundaries.

## Why a modular monolith

- One deployable unit keeps operations simple while the product is young.
- Strong in-process consistency (database transactions across modules), which
  matters for payroll correctness.
- Module boundaries are enforced by convention and folder structure, so a
  module can be extracted into a service later if load or team size demands
  it. Microservices are explicitly out of scope for now
  (see `docs/decisions/0001-modular-monolith.md`).

## Application boundaries

| Area                    | Route prefix         | Audience                                                     |
| ----------------------- | -------------------- | ------------------------------------------------------------ |
| Public                  | `/` (`app/(public)`) | Anonymous visitors                                           |
| Authentication          | `app/(auth)`         | Users signing in, resetting passwords, accepting invitations |
| Platform administration | `/platform`          | ShiftPay operators (platform roles only)                     |
| Organization workspace  | `/workspace`         | Organization admins, managers, employees                     |
| API                     | `/api`               | Health checks, webhooks, device integrations                 |

Each area has its own layout boundary. The platform and workspace areas use
**separate navigation configurations** (`src/config/navigation/platform.ts`
and `workspace.ts`) and will be protected by separate authorization checks.

### Platform vs organization environments

- **Platform administration** is operated by the ShiftPay SaaS owner. It
  provisions organization workspaces (organizations cannot self-register),
  manages subscription plans, billing, enabled modules and platform settings.
  Platform roles grant no implicit access to an organization's business data.
- **Organization workspace** is operated by each organization's own
  administrators. Everything inside it is scoped to exactly one organization
  (the tenant) per request.

## Request flow

```
Browser
  │  HTTPS request (page, server action, or /api route)
  ▼
proxy.ts (optional, future)      cheap optimistic checks only: redirects for
  │                              missing session cookie, security headers
  ▼
Route segment (layout/page, server action, route handler)   thin
  │  1. parse + validate input with Zod
  │  2. resolve the authenticated user from the session (server-side)
  │  3. resolve the TenantContext (organization + verified membership)
  │  4. call a module service
  ▼
Module service (src/modules/<m>/service.ts)
  │  business rules, permission policy checks, transactions
  ▼
Repository (src/modules/<m>/repository.ts)
  │  Prisma queries, always scoped by organizationId
  ▼
PostgreSQL (shared schema, tenant ids, Row-Level Security where appropriate)
```

Errors thrown anywhere are `AppError`s (expected) or unexpected errors; route
handlers convert them with `handleRouteError`, and route segments render
`error.tsx` boundaries. Unexpected errors are logged in full and shown to the
user only as a generic message with a reference digest.

## Frontend / backend responsibilities

- **Server Components (default)** fetch data through services and render HTML.
  They are the only components that may import `@/lib/db`, `@/config/env` or
  anything under `src/server` (enforced by `server-only` imports and ESLint).
- **Client Components** (`"use client"`) handle interactivity only: navigation
  state, forms, dialogs. They receive plain serializable props and never see
  secrets or raw database records.
- **Server Actions / route handlers** are the write path. They validate input,
  authorize on the server and delegate to services. Hiding a button is never
  an authorization control.
- **Configuration**: server-only values come from `@/config/env` (validated
  with Zod, lazily); browser-safe values from `@/config/env.client`
  (`NEXT_PUBLIC_*` only); static application settings from `@/config/app`.

### Next.js 16 specifics

- `cacheComponents` is enabled. Anything that reads request data (cookies,
  headers, the session) must sit behind a `<Suspense>` boundary or in a
  dynamic route handler; static shells are prerendered. Authenticated pages
  must follow `node_modules/next/dist/docs/app/guides/authentication-with-cache-components.md`.
- Middleware is now called **Proxy** (`src/proxy.ts`). It is for optimistic
  checks only; real authorization happens in the data access layer.

## Domain module boundaries

Modules live in `src/modules/<module>` (see `src/modules/README.md` for the
list and the internal layout). Rules:

1. A module exposes services; other modules call those services and never
   import another module's repository or Prisma queries.
2. Every service function that touches tenant-owned data receives a
   `TenantContext` (`src/lib/tenancy/types.ts`).
3. Shared infrastructure (db, validation, errors, logging, auth, tenancy,
   permissions) lives in `src/lib`. Cross-module orchestration (e.g.
   provisioning an organization) lives in `src/server/services`.
4. UI primitives live in `src/components/ui` (shadcn/ui), application chrome
   in `src/components/layout` and `src/components/navigation`, generic states
   in `src/components/shared`. Module-specific UI stays inside the module.

## Source layout

```
prisma/              schema.prisma, migrations/
prisma.config.ts     Prisma ORM 7 CLI configuration (datasource URL)
scripts/             CLI scripts (db-check)
src/app/             routes: (public), (auth), platform, workspace, api
src/components/      ui (shadcn), layout, navigation, shared
src/config/          env validation, app config, navigation configs
src/generated/       Prisma client output (generated, git-ignored)
src/lib/             auth, db, errors, logging, permissions, tenancy, validation, utils
src/modules/         business domain modules (created per phase)
src/server/          cross-module services, repositories, policies
tests/               unit, integration, e2e
docs/                architecture, database, modules, api, decisions
```
