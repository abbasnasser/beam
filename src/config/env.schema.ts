import { z } from "zod";

/**
 * Environment variable schemas.
 *
 * This file is framework-agnostic (no `server-only`) so that CLI scripts
 * (seed, db:check) can validate the same variables the app uses.
 * Application code must import from `@/config/env` (server) or
 * `@/config/env.client` (browser-safe) instead of reading `process.env`.
 */

export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  /** Directory for employee documents and photos. Keep it outside the web root. */
  UPLOAD_DIR: z.string().min(1).default(".data/uploads"),
  /** Base URL of the internal scheduling solver (services/scheduler). */
  SCHEDULER_URL: z.url().default("http://127.0.0.1:8001"),
  /** Shared secret for the solver. Required before generation can run. */
  SCHEDULER_TOKEN: z.string().min(16).optional(),
  /** Attendance AI analysis. Server-only: the key is never sent to the browser. */
  ATTENDANCE_AI_PROVIDER: z.enum(["deepseek"]).default("deepseek"),
  DEEPSEEK_API_KEY: z.string().min(10).optional(),
  DEEPSEEK_MODEL: z.string().min(1).default("deepseek-flash"),
  DEEPSEEK_BASE_URL: z.url().default("https://api.deepseek.com"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine(
      (value) => value.startsWith("postgresql://") || value.startsWith("postgres://"),
      "DATABASE_URL must be a PostgreSQL connection string",
    ),
  /** Signs session cookies and tokens. Generate with `openssl rand -base64 32`. */
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
});

export const clientEnvSchema = z.object({
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default("ShiftPay"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type ClientEnv = z.infer<typeof clientEnvSchema>;

/** Formats Zod issues without echoing values (which may be secrets). */
export function formatEnvIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`).join("\n");
}

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(
      `Invalid server environment variables:\n${formatEnvIssues(result.error)}\n` +
        "See .env.example for the expected configuration.",
    );
  }
  return result.data;
}
