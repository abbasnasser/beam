# Technology stack

Versions are the exact versions resolved in `package-lock.json` at project
initialization (December 2026). Only stable releases are used: no canary,
beta or release-candidate builds.

## Runtime and framework

| Library              | Version                      | Why                                                                                                                                                                                       | Alternatives considered                                                                               |
| -------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Node.js              | ≥ 22.12 (developed on 22.14) | LTS; required by Prisma 7 and Next 16.                                                                                                                                                    | —                                                                                                     |
| Next.js (App Router) | 16.5.1                       | Server Components, server actions, route handlers and layouts in one framework; Cache Components for fast static shells.                                                                  | Remix / React Router 7 (smaller ecosystem for this use case), separate SPA + API (more moving parts). |
| React / React DOM    | 19.3.1                       | Required by Next 16.                                                                                                                                                                      | —                                                                                                     |
| TypeScript           | 6.0.3                        | Strict typing. TypeScript 7.x (native compiler) is released, but `typescript-eslint` and `eslint-config-next` currently support `<6.1`, so 6.0 is the newest mutually compatible version. | TypeScript 7 (revisit when lint tooling supports it).                                                 |

## UI

| Library                                        | Version             | Why                                                                                                 | Alternatives considered                                  |
| ---------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Tailwind CSS                                   | 4.3.3               | Utility-first styling with CSS-variable design tokens; integrated through `@tailwindcss/turbopack`. | CSS Modules (slower to build a consistent system).       |
| shadcn/ui (CLI)                                | 4.24.1              | Owned, editable component source in `src/components/ui`; style `base-nova`.                         | MUI / Mantine (heavier, harder to restyle to the brand). |
| Base UI (`@base-ui/react`)                     | 1.9.0               | Accessible headless primitives used by the current shadcn styles (replaces Radix in new projects).  | Radix UI.                                                |
| lucide-react                                   | 1.91.0              | Icon set used by shadcn.                                                                            | —                                                        |
| `cn`, class-variance-authority, tw-animate-css | 0.5.2, 0.7.1, 1.4.0 | Class merging, component variants, animations (installed by shadcn).                                | clsx + tailwind-merge (what `cn` replaces).              |

## Data

| Library                                 | Version         | Why                                                                                                                                                                                                    | Alternatives considered                                                  |
| --------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| PostgreSQL                              | 17 (local)      | Relational integrity, transactions, Row-Level Security for tenant isolation.                                                                                                                           | MySQL (no RLS).                                                          |
| Prisma ORM (`prisma`, `@prisma/client`) | 7.10.1          | Typed client, migrations, mature tooling. Prisma 7 uses `prisma.config.ts` and driver adapters. The npm `latest` tag currently points to an 8.0 release candidate, which is deliberately **not** used. | Drizzle ORM (closer to SQL, fewer guard rails for a large team), Kysely. |
| `@prisma/adapter-pg` + `pg`             | 7.10.1 + 8.23.1 | Prisma 7 driver adapter over node-postgres; transaction-local settings for RLS work with its pool.                                                                                                     | —                                                                        |
| Zod                                     | 4.6.7           | Runtime validation for env, inputs and forms with inferred types.                                                                                                                                      | Valibot, Yup.                                                            |

## Quality

| Library                | Version | Why                                                                                                                                                            |
| ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ESLint                 | 9.39.5  | `eslint-config-next` 16.5 plugins (react, import, jsx-a11y) declare support up to ESLint 9; ESLint 10 installs with peer-dependency conflicts, so 9.x is used. |
| eslint-config-next     | 16.5.1  | Next.js, React, hooks, a11y and TypeScript rules.                                                                                                              |
| eslint-config-prettier | 10.2.0  | Disables formatting rules that conflict with Prettier.                                                                                                         |
| Prettier               | 3.10.2  | Formatting, with `prettier-plugin-tailwindcss` 0.8.1 for class ordering.                                                                                       |
| Vitest                 | 5.1.2   | Fast unit and integration tests with TypeScript and path aliases.                                                                                              |
| tsx                    | 4.23.16 | Runs TypeScript scripts (db check, future seed).                                                                                                               |
| dotenv                 | 18.0.10 | Loads `.env` for Prisma CLI and scripts (Next.js loads it itself for the app).                                                                                 |
| server-only            | 0.0.1   | Build-time guard against importing server modules into Client Components.                                                                                      |

## Authentication

| Library     | Version | Why                                                                                                                                                                                                                     | Alternatives considered                                                                                   |
| ----------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Better Auth | 1.7.30  | Maintained, TypeScript-first; email/password with scrypt hashing, database sessions, password reset, database-backed rate limiting, origin checks; Prisma adapter; works with Next.js 16. Used for authentication only. | Auth.js (v5 still beta, weak credentials support), Lucia (deprecated), hosted IdPs, custom. See ADR 0002. |

## Known issues at initialization

- `npm audit` reports a high-severity advisory in `effect`, a dependency of
  the Prisma 7 CLI (`@prisma/config`). It affects the development CLI only,
  not the runtime client. The only offered fix downgrades Prisma to 6.x, so it
  is accepted for now and should be re-checked on each Prisma update.
