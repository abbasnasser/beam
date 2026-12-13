# Database documentation

- [SCHEMA.md](SCHEMA.md): every Phase 1 model, its purpose, constraints, and the deletion and retention policy.
- Migrations: `prisma/migrations`. Hand-written SQL (CHECK constraints, NULLS NOT DISTINCT unique indexes, the append-only audit trigger) is at the end of each migration file.
- Seed: `prisma/seed.ts` (permissions, system roles, optional first Super Admin).

Workforce, scheduling, attendance and payroll tables are designed in later phases.
