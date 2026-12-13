# ADR 0001: Modular monolith

- Status: Accepted
- Date: 2026-12-13

## Context

ShiftPay spans many domains (identity, organizations, workforce, scheduling,
attendance, payroll...) that share data and need transactional consistency,
especially around payroll. The team is small and the product is new.

## Decision

Build a single Next.js application backed by a single PostgreSQL database,
organized into domain modules under `src/modules`, with shared infrastructure
in `src/lib` and cross-module orchestration in `src/server`. Modules interact
only through exported services.

## Consequences

- Simple deployment and local development; cross-module transactions are easy.
- Boundaries depend on discipline: enforced by folder conventions, code review
  and lint rules (e.g. no server imports in client code).
- A module with distinct scaling needs (e.g. attendance ingestion from
  devices) can be extracted later behind its existing service interface.
