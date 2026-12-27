# ShiftPay

ShiftPay is a multi-tenant SaaS platform for workforce management and payroll,
built for organizations such as hospitals, clinics, factories, hotels and
retail businesses that manage employees, shifts, attendance and pay.

It has two environments:

- **Platform administration** (`/platform`): run by the ShiftPay owner to
  provision organization workspaces and manage the platform. Organizations
  cannot register themselves.
- **Organization workspace** (`/workspace/<slug>`): run by each organization's
  administrators for their own people and settings.

> **Status:** identity, multi-tenancy, organization provisioning, workforce,
> compensation, scheduling, attendance review and payroll runs are built. Employee
> payslips, reporting and billing are not. See [the roadmap](docs/architecture/IMPLEMENTATION_ROADMAP.md).

## Technology stack

Next.js 16 (App Router) · React 19 · TypeScript 6 (strict) · Tailwind CSS 4 ·
shadcn/ui (Base UI) · Prisma ORM 7 · PostgreSQL · Better Auth · Zod 4 ·
ESLint 9 · Prettier 3 · Vitest. Details: [TECH_STACK.md](docs/architecture/TECH_STACK.md).

## Prerequisites

- Node.js **22.12 or newer** and npm
- PostgreSQL **15 or newer** (developed against 17). Version 15+ is required
  for the `NULLS NOT DISTINCT` unique indexes.

## Installation

```bash
npm install          # also runs `prisma generate`
cp .env.example .env # then edit .env
```

## Environment configuration

| Variable                                         | Scope      | Required                             | Description                                                           |
| ------------------------------------------------ | ---------- | ------------------------------------ | --------------------------------------------------------------------- |
| `DATABASE_URL`                                   | server     | yes                                  | `postgresql://USER:PASSWORD@localhost:5432/shiftpay?schema=public`    |
| `BETTER_AUTH_SECRET`                             | server     | yes                                  | 32+ random characters; signs session cookies and tokens               |
| `APP_URL`                                        | server     | no (default `http://localhost:3000`) | Public base URL; the only origin trusted for auth requests            |
| `LOG_LEVEL`                                      | server     | no (default `info`)                  | `debug`, `info`, `warn` or `error`                                    |
| `NEXT_PUBLIC_APP_NAME`                           | browser    | no (default `ShiftPay`)              | Display name                                                          |
| `SEED_SUPER_ADMIN_EMAIL` / `_NAME` / `_PASSWORD` | seed only  | no                                   | First Super Admin account, created by `npm run db:seed`               |
| `TEST_DATABASE_URL`                              | tests only | no                                   | Overrides the default `<database>_test` used by integration/e2e tests |

Generate a secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Server variables are only readable through `@/config/env` (`server-only`);
only `NEXT_PUBLIC_*` variables reach the browser.

## Database setup

1. Create a database and user (PostgreSQL superuser shell):

   ```sql
   CREATE USER shiftpay WITH PASSWORD 'choose-a-strong-password';
   CREATE DATABASE shiftpay OWNER shiftpay;
   ```

2. Set `DATABASE_URL` in `.env` and check it: `npm run db:check`.
3. Apply migrations: `npm run db:migrate` (development) or `npm run db:deploy`.
4. Seed permissions and system roles: `npm run db:seed`.

Schema reference: [docs/database/SCHEMA.md](docs/database/SCHEMA.md).

## Authentication setup

1. Set `BETTER_AUTH_SECRET` and `APP_URL`.
2. Put the first Super Admin in `SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_NAME`
   and `SEED_SUPER_ADMIN_PASSWORD` (12+ characters), run `npm run db:seed`, then
   delete the password from `.env`.
3. `npm run dev`, open http://localhost:3000/login and sign in.
4. Go to **Platform admin → Organizations → New organization** to provision a
   workspace and its first Organization Admin.

Password-reset emails need an email provider, which is not configured yet: in
development the reset link is printed in the server log. Details:
[AUTHENTICATION.md](docs/architecture/AUTHENTICATION.md).

## Development commands

| Command                                          | Purpose                                               |
| ------------------------------------------------ | ----------------------------------------------------- |
| `npm run dev`                                    | Dev server on http://localhost:3000                   |
| `npm run typecheck`                              | Route types + `tsc --noEmit`                          |
| `npm run lint` / `lint:fix`                      | ESLint                                                |
| `npm run format` / `format:check`                | Prettier                                              |
| `npm run check`                                  | Typecheck, lint, format check, unit tests             |
| `npm run db:generate`                            | Regenerate the Prisma client (`src/generated/prisma`) |
| `npm run db:migrate` / `db:deploy` / `db:status` | Migrations                                            |
| `npm run db:seed`                                | Permissions, roles, optional first Super Admin        |
| `npm run db:studio`                              | Prisma Studio                                         |
| `npm run db:check`                               | Test the database connection                          |

## Build commands

```bash
npm run build
npm run start
```

## Testing commands

```bash
npm test                    # unit tests, no database
npm run test:integration    # acceptance tests against <database>_test
npm run build && npm run test:e2e   # HTTP tests against the production build
```

Integration and e2e tests create `<your database>_test` on the same server if
it does not exist, apply migrations and seed it. They never touch the
development database and never reset data; every test uses unique names.

## Documentation

- [System overview](docs/architecture/SYSTEM_OVERVIEW.md)
- [Multi-tenancy](docs/architecture/MULTI_TENANCY.md)
- [Authentication and authorization](docs/architecture/AUTHENTICATION.md)
- [Database schema](docs/database/SCHEMA.md)
- [Technology stack](docs/architecture/TECH_STACK.md)
- [Implementation roadmap](docs/architecture/IMPLEMENTATION_ROADMAP.md)
- [Architecture decisions](docs/decisions)
- [Payroll rules and workflow](docs/modules/PAYROLL.md)
- [Domain modules](src/modules/README.md)
