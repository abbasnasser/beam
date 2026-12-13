import { defineConfig } from "vitest/config";

import { E2E_ENV } from "./tests/support/e2e-env";
import { alias } from "./tests/support/vitest-alias";

/**
 * HTTP-level acceptance tests against the production build.
 * `npm run build && npm run test:e2e`
 */
export default defineConfig({
  resolve: { alias },
  test: {
    environment: "node",
    include: ["tests/e2e/**/*.test.ts"],
    globalSetup: ["./tests/support/e2e-setup.ts"],
    env: E2E_ENV,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
