import { clientEnvSchema } from "./env.schema";

/**
 * Browser-safe environment. Only NEXT_PUBLIC_* variables belong here.
 * Next.js inlines these at build time, so each one must be referenced
 * explicitly (not via a dynamic `process.env[key]` lookup).
 */
export const clientEnv = clientEnvSchema.parse({
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
});
