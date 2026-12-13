# ShiftPay

ShiftPay is a multi-tenant SaaS platform for workforce management and payroll,
built for organizations such as hospitals, clinics, factories, hotels and
retail businesses that manage employees, shifts, attendance and pay.

It has two environments:

- **Platform administration** — run by the ShiftPay owner to provision
  organization workspaces, manage plans, billing, enabled modules and platform
  settings. Organizations cannot register themselves.
- **Organization workspace** — run by each organization's administrators to
  manage employees, departments, schedules, attendance, compensation and payroll.

> **Status:** Phase 0 (project foundation). No business modules or database
> models exist yet. See [the roadmap](docs/architecture/IMPLEMENTATION_ROADMAP.md).

## Technology stack

Next.js 16 (App Router) · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 ·
shadcn/ui (Base UI) · Prisma ORM 7 · PostgreSQL · Zod 4 · ESLint 9 · Prettier 3 ·
Vitest. Details and reasons: [TECH_STACK.md](docs/architecture/TECH_STACK.md).

## Prerequisites

- Node.js **22.12 or newer** and npm
- PostgreSQL **15 or newer** (developed against 17), running locally or remotely

## Installation

```bash
npm install          # also runs `prisma generate`
cp .env.example .env # then edit .env
```

## Environment configuration

All variables are validated with Zod at startup (`src/config/env.schema.ts`).

| Variable               | Scope   | Required                             | Description                                                                                           |
| ---------------------- | ------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | server  | yes                                  | PostgreSQL connection string, e.g. `postgresql://USER:PASSWORD@localhost:5432/shiftpay?schema=public` |
| `APP_URL`              | server  | no (default `http://localhost:3000`) | Public base URL                                                                                       |
| `LOG_LEVEL`            | server  | no (default `info`)                  | `debug`, `info`, `warn` or `error`                                                                    |
| `NODE_ENV`             | server  | no                                   | Set by Next.js                                                                                        |
| `NEXT_PUBLIC_APP_NAME` | browser | no (default `ShiftPay`)              | Display name                                                                                          |

Server variables are only readable through `@/config/env`, which is marked
`server-only`; only `NEXT_PUBLIC_*` variables ever reach the browser.

## Database setup

1. Create a database and a user, for example in `psql` as a superuser:

   ```sql
   CREATE USER shiftpay WITH PASSWORD 'choose-a-strong-password';
   CREATE DATABASE shiftpay OWNER shiftpay;
   ```

2. Put the connection string in `.env` as `DATABASE_URL`.
3. Check connectivity:

   ```bash
   npm run db:check
   ```

4. Once the schema is introduced (database architecture phase), apply
   migrations with `npm run db:migrate` (development) or `npm run db:deploy`
   (production).

The running app also exposes `GET /api/health`, which returns `200` when the
database answers and `503` otherwise.

## Development commands

| Command                                   | Purpose                                                  |
| ----------------------------------------- | -------------------------------------------------------- |
| `npm run dev`                             | Start the dev server on http://localhost:3000            |
| `npm run typecheck`                       | Generate route types and run `tsc --noEmit`              |
| `npm run lint` / `npm run lint:fix`       | ESLint                                                   |
| `npm run format` / `npm run format:check` | Prettier                                                 |
| `npm run check`                           | Typecheck, lint, format check and tests together         |
| `npm run db:generate`                     | Regenerate the Prisma client into `src/generated/prisma` |
| `npm run db:validate`                     | Validate `prisma/schema.prisma`                          |
| `npm run db:migrate`                      | Create/apply migrations in development                   |
| `npm run db:status`                       | Show migration status                                    |
| `npm run db:studio`                       | Open Prisma Studio                                       |
| `npm run db:check`                        | Test the database connection                             |

## Build commands

```bash
npm run build   # production build
npm run start   # serve the production build
```

## Testing commands

```bash
npm test            # unit + integration tests (Vitest)
npm run test:watch  # watch mode
```

Tests live in `tests/unit`, `tests/integration` and `tests/e2e` (end-to-end
tests are added with the first user-facing flows).

## Documentation

- [System overview](docs/architecture/SYSTEM_OVERVIEW.md)
- [Multi-tenancy](docs/architecture/MULTI_TENANCY.md)
- [Technology stack](docs/architecture/TECH_STACK.md)
- [Implementation roadmap](docs/architecture/IMPLEMENTATION_ROADMAP.md)
- [Architecture decisions](docs/decisions)
- [Domain modules](src/modules/README.md)
