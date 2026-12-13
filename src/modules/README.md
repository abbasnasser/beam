# Domain modules

ShiftPay is a modular monolith. Each business domain lives in its own folder
under `src/modules/` and is created when its phase starts (see
`docs/architecture/IMPLEMENTATION_ROADMAP.md`); empty placeholder folders are
intentionally not committed.

| Module            | Responsibility                                               |
| ----------------- | ------------------------------------------------------------ |
| `platform`        | Plans, billing, enabled modules, platform settings           |
| `organizations`   | Organization workspaces, provisioning, organization settings |
| `identity`        | User accounts, sessions, memberships, invitations            |
| `workforce`       | Employee records (separate from login accounts)              |
| `departments`     | Departments, sites, cost centres                             |
| `scheduling`      | Shifts, rosters, AI-assisted schedule generation             |
| `attendance`      | Clock events and device integrations                         |
| `reconciliation`  | Matching attendance against schedules, exceptions            |
| `compensation`    | Pay rules, rates, allowances                                 |
| `payroll`         | Payroll runs, calculation, approval                          |
| `employee-portal` | Employee self-service                                        |
| `notifications`   | Email / in-app notifications                                 |
| `reporting`       | Reports and exports                                          |

## Module layout

```
src/modules/<module>/
├── components/     # UI used only by this module (server or client)
├── schemas.ts      # Zod input/output schemas
├── service.ts      # Use cases; receives a TenantContext for tenant data
├── repository.ts   # Prisma access, always filtered by organizationId
├── policies.ts     # Permission checks for this module's actions
├── types.ts
└── __tests__/
```

## Rules

1. Modules talk to each other through their exported services, never by
   importing another module's repository.
2. Route handlers, server actions and pages stay thin: parse input, resolve
   the caller and tenant context, call a service, map the result.
3. Every function that touches tenant-owned data takes a `TenantContext`.
4. Shared infrastructure goes in `src/lib`; cross-module server plumbing goes
   in `src/server`.
