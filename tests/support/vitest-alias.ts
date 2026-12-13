import { fileURLToPath } from "node:url";

/** Path aliases shared by every Vitest config. */
export const alias = {
  "@": fileURLToPath(new URL("../../src", import.meta.url)),
  // `server-only` throws outside React Server Components; tests run in Node.
  "server-only": fileURLToPath(new URL("./server-only.ts", import.meta.url)),
};
