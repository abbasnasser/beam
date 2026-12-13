import { defineConfig } from "vitest/config";

import { getTestDatabaseUrl } from "./tests/support/test-database";
import { alias } from "./tests/support/vitest-alias";

/**
 * Integration + acceptance tests against a real PostgreSQL test database
 * ("<dev db>_test", migrated and seeded on every run). `npm run test:integration`
 */
export default defineConfig({
  resolve: { alias },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["./tests/support/integration-setup.ts"],
    env: {
      DATABASE_URL: getTestDatabaseUrl(),
      BETTER_AUTH_SECRET: "integration-tests-only-secret-not-used-in-any-environment",
      LOG_LEVEL: "warn",
    },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
