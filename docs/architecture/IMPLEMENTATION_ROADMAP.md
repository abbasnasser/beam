# Implementation roadmap

Each phase ends with type checks, lint, tests and a production build passing,
and with documentation updated. A phase does not start until the previous one
is reviewed.

| #   | Phase                                       | Scope                                                                                                                                                           | Status  |
| --- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Project foundation                          | Next.js, TypeScript, Tailwind, shadcn/ui, Prisma connection, env validation, error/logging/validation conventions, layouts, docs. No business logic, no schema. | Done    |
| 2   | Database architecture and complete ERD      | Approved ERD for all domains; tenant keys, constraints, indexes, soft deletion, retention; RLS plan per table.                                                  | Next    |
| 3   | Authentication and multi-tenancy            | Auth library integration, sessions, password hashing and reset, invitations, memberships, `resolveTenantContext`, tenant-scoped data access, RLS policies.      | Planned |
| 4   | Platform administration                     | Organization provisioning, plans, enabled modules, platform settings, audit log.                                                                                | Planned |
| 5   | Organization administration                 | Organization profile and settings, members, invitations.                                                                                                        | Planned |
| 6   | Workforce and employee management           | Employee records (separate from user accounts), departments, sites, employment details.                                                                         | Planned |
| 7   | Roles and permissions                       | Organization role management UI, permission catalogue, policy coverage tests.                                                                                   | Planned |
| 8   | Scheduling                                  | Shift templates, rosters, assignment rules, conflicts.                                                                                                          | Planned |
| 9   | AI-assisted scheduling                      | Schedule suggestions under constraints, human approval.                                                                                                         | Planned |
| 10  | Attendance integrations                     | Clock-in sources: web, mobile, biometric/device integrations via API.                                                                                           | Planned |
| 11  | Attendance reconciliation                   | Matching attendance to schedules, exceptions, approvals.                                                                                                        | Planned |
| 12  | Compensation configuration                  | Pay rules, rates, overtime, allowances, deductions.                                                                                                             | Planned |
| 13  | Payroll calculation and approval            | Payroll runs, calculation engine, review, approval, locking, exports.                                                                                           | Planned |
| 14  | Employee self-service portal                | Schedules, attendance, payslips, requests.                                                                                                                      | Planned |
| 15  | Reporting, billing and production readiness | Reports, subscription billing, observability, backups, security review, load testing.                                                                           | Planned |
