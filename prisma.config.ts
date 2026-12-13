import "dotenv/config";
import { defineConfig } from "prisma/config";

/**
 * Prisma ORM 7 configuration.
 *
 * DATABASE_URL is read here for CLI commands (migrate, studio, db execute).
 * The application itself validates environment variables in src/config/env.ts.
 *
 * `process.env` is used (rather than Prisma's strict `env()` helper) so that
 * `prisma generate` still works in CI/build environments where no database
 * URL is configured; commands that actually need a connection fail clearly.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
