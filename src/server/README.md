# Server layer

Cross-module server code that is not owned by a single domain module.
Everything here is server-only and must start with `import "server-only"`.

- `services/` — application services that orchestrate several modules
  (for example, provisioning an organization touches organizations,
  identity and permissions).
- `repositories/` — shared data-access helpers (tenant-scoped query helpers,
  transaction utilities).
- `policies/` — shared authorization policies used by more than one module.

Folders are created when the first file needs them.
