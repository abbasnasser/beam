# ShiftPay Phase 0 report: project initialization

Date: 2026-12-13 · Location: `C:\Users\abbas\Desktop\Beam`

## Approach

The folder held only an empty git repository (branch `master`, no commits, no
remote), so the project was initialized **in place**. Nothing existed to
preserve. The Next.js scaffold was generated in a temporary folder (npm
rejects the capitalised folder name "Beam" as a package name) and copied in;
the package is named `shiftpay`. The repository root is the application root,
so the `shiftpay/` level in the brief maps to `Beam/`.

## 1. Final project structure

```
Beam/
├── prisma/schema.prisma          generator + datasource only (no models)
├── prisma.config.ts              Prisma 7 CLI config (DATABASE_URL)
├── scripts/db-check.ts           npm run db:check
├── public/
├── src/
│   ├── app/
│   │   ├── (public)/page.tsx     landing page (no self sign-up)
│   │   ├── (auth)/layout.tsx     auth layout boundary
│   │   ├── platform/             layout, page, loading, error (platform nav)
│   │   ├── workspace/            layout, page, loading, error (workspace nav)
│   │   ├── api/health/route.ts   DB readiness probe
│   │   ├── layout.tsx, globals.css, not-found.tsx
│   ├── components/
│   │   ├── ui/                   shadcn/ui (16 components)
│   │   ├── layout/               app-shell, page-container, page-header
│   │   ├── navigation/           sidebar, sidebar-nav, mobile-nav, top-nav, breadcrumbs, types
│   │   └── shared/               brand-mark, loading-state, empty-state, error-state
│   ├── config/                   env.schema, env (server-only), env.client, app, navigation/{platform,workspace,index}
│   ├── lib/
│   │   ├── auth/types.ts         AuthenticatedUser boundary
│   │   ├── db/                   create-client, client (singleton), health, index
│   │   ├── errors/               AppError, toErrorBody, handleRouteError
│   │   ├── logging/              structured logger with redaction
│   │   ├── permissions/types.ts  permission scope/key boundary
│   │   ├── tenancy/types.ts      TenantContext boundary
│   │   ├── validation/           parseOrThrow, shared Zod primitives
│   │   └── utils.ts              cn()
│   ├── modules/README.md         module list, layout and rules
│   ├── server/README.md          services / repositories / policies conventions
│   └── generated/prisma/         Prisma client (generated, git-ignored)
├── docs/
│   ├── architecture/             SYSTEM_OVERVIEW, MULTI_TENANCY, TECH_STACK, IMPLEMENTATION_ROADMAP
│   ├── decisions/                0001 modular monolith, 0002 authentication approach
│   ├── database/README.md
│   └── reports/PHASE_0_REPORT.md
├── tests/unit/foundation.test.ts, tests/support/server-only.ts
├── .env.example, .gitignore, .prettierrc.json, .prettierignore
├── eslint.config.mjs, tsconfig.json, vitest.config.mts, components.json, next.config.ts
└── README.md, AGENTS.md (written by Next.js), package.json
```

Deviations from the suggested tree, on purpose: module folders and
`src/server/*` subfolders are not created empty (the brief asked for no
imitation files); their purpose is documented in the two READMEs and they are
created when their phase starts. `src/lib/logging` was added for the logging
conventions. `src/types` is not created yet because no cross-cutting types
exist beyond the boundary types in `src/lib`.

## 2. Technologies and versions

Next.js 16.5.1 · React 19.3.1 · TypeScript 6.0.3 · Tailwind CSS 4.3.3 ·
shadcn CLI 4.24.1 (style base-nova on Base UI 1.9.0) · lucide-react 1.91.0 ·
Prisma / @prisma/client / @prisma/adapter-pg 7.10.1 · pg 8.23.1 · Zod 4.6.7 ·
ESLint 9.39.5 · eslint-config-next 16.5.1 · Prettier 3.10.2 · Vitest 5.1.2 ·
tsx 4.23.16 · dotenv 18.0.10. Full table with reasons: `docs/architecture/TECH_STACK.md`.

Version choices that differ from "newest on npm", for compatibility:

- **TypeScript 6.0.3**, not 7.0: typescript-eslint and eslint-config-next support `<6.1`.
- **ESLint 9.39.5**, not 10: the scaffold picked 10, but the react, import and jsx-a11y plugins in eslint-config-next only declare support up to 9 (npm showed invalid peers).
- **Prisma 7.10.1**: npm's `latest` tag for `prisma` points to `8.0.0-rc.43`, a release candidate, so the latest stable 7.x is used.

## 3. Important architectural decisions

- Modular monolith (ADR 0001). Routes stay thin; logic goes in module services; data access in repositories; checks in policies.
- Separate layout boundaries and **separate navigation configs** for platform and workspace; the auth group has its own bare layout.
- Next.js Cache Components stay enabled (scaffold default). Session-reading UI must sit behind `<Suspense>`; documented in SYSTEM_OVERVIEW.
- Environment: one Zod schema; server values only through `@/config/env` (`server-only`, lazy so builds don't need secrets); browser values only `NEXT_PUBLIC_*` via `@/config/env.client`. ESLint forbids `process.env` elsewhere and forbids importing db/env/server/Prisma code from components.
- Prisma 7: `prisma.config.ts`, client generated into `src/generated/prisma`, connection through `@prisma/adapter-pg`; one client per process cached on `globalThis` (survives dev hot reload), created lazily.
- Errors: `AppError` with fixed codes and statuses; unexpected errors become a generic 500 and are logged in full server-side.
- Logging: dependency-free structured logger, JSON in production, redacts keys like password/token/cookie/secret.
- Multi-tenancy: `TenantContext` is the only accepted proof of tenant; built server-side after verifying membership; shared schema with `organization_id` plus RLS; Prisma/pooling RLS considerations documented (transaction-local `set_config`, non-owner app role without BYPASSRLS, PgBouncer caveats).
- Authentication: no library installed. Recommendation (ADR 0002, status Proposed): Better Auth for credentials, hashing, sessions, reset and rate limiting; organizations, memberships and RBAC stay in ShiftPay's own models. User accounts and employee records are separate entities.
- Design tokens: deep navy primary, light-gray canvas, white cards, subtle borders, semantic success/warning/info/destructive colours, light and dark sets.

## 4. Files created or modified

Modified from the scaffold: `package.json`, `package-lock.json`, `tsconfig.json`, `eslint.config.mjs`, `.gitignore`, `README.md`, `src/app/layout.tsx`, `src/app/globals.css`. Deleted: `src/app/page.tsx` (moved to `(public)`), the five starter SVGs in `public/`.
Everything else listed in section 1 is new.

## 5. Commands to run the application

```bash
npm install
cp .env.example .env        # set DATABASE_URL
npm run dev                 # http://localhost:3000
npm run build && npm run start
```

## 6. Environment variables

Required: `DATABASE_URL`. Optional: `APP_URL`, `LOG_LEVEL`, `NEXT_PUBLIC_APP_NAME` (`NODE_ENV` is set by Next.js). See `.env.example`.

## 7. Database setup

Create a role and database (e.g. `CREATE USER shiftpay ...; CREATE DATABASE shiftpay OWNER shiftpay;`), set `DATABASE_URL`, then run `npm run db:check`. There are no migrations yet; `npm run db:migrate` applies them once the schema exists.

## 8. Tests and build results

| Check                                            | Result                                                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm install`                                    | Passed                                                                                                                                     |
| `npm run typecheck` (next typegen + tsc, strict) | Passed, 0 errors                                                                                                                           |
| `npm run lint`                                   | Passed, 0 problems                                                                                                                         |
| `npm run format:check`                           | Passed                                                                                                                                     |
| `npm test` (Vitest)                              | Passed, 6 of 6 (env validation, error mapping, validation helpers)                                                                         |
| `npm run build`                                  | Passed; `/`, `/platform`, `/workspace` static, `/api/health` dynamic                                                                       |
| `prisma validate` / `prisma generate`            | Passed                                                                                                                                     |
| Production smoke test (`next start`)             | `/`, `/platform`, `/workspace` 200; unknown path 404; `/api/health` 503 because no database is configured                                  |
| `npm run db:check`                               | **Not run successfully**: no `DATABASE_URL` is configured. A PostgreSQL 17 service is running on this PC, but its credentials are unknown. |

## 9. Outstanding issues

- Database connectivity is untested until a `DATABASE_URL` is provided.
- `npm audit`: 3 high-severity findings, all from `effect` inside the Prisma 7 CLI (dev tool only, not the runtime client). The only automatic fix downgrades Prisma to 6.x, so it is left as is.
- `/platform` and `/workspace` are reachable without sign-in until authentication lands. They show only empty states and no data.
- Nothing is committed yet (as instructed).

## 10. Scope confirmation

No business modules were implemented and no database schema was invented:
`prisma/schema.prisma` has no models; there is no scheduling, attendance,
reconciliation, compensation, payroll, employee CRUD, fake dashboard data,
fake users, credentials or authentication.
