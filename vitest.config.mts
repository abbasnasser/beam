import { defineConfig } from "vitest/config";

import { alias } from "./tests/support/vitest-alias";

/** Unit tests: no database, no network. `npm test` */
export default defineConfig({
  resolve: { alias },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
  },
});
