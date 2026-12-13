import "server-only";

import { parseServerEnv, type ServerEnv } from "./env.schema";

/**
 * Validated server-side environment.
 *
 * Importing this module from a Client Component fails the build (`server-only`),
 * which guarantees secrets such as DATABASE_URL never reach the browser bundle.
 *
 * Validation is lazy (on first access) so `next build` can analyse routes
 * without a database URL; any request that needs configuration fails fast
 * with a descriptive error that never echoes secret values.
 */
let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
