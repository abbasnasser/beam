import { clientEnv } from "./env.client";

/**
 * Centralized, browser-safe application configuration.
 * Server-only settings live in `@/config/env` and must not be added here.
 */
export const appConfig = {
  name: clientEnv.NEXT_PUBLIC_APP_NAME,
  description: "Workforce management and payroll for multi-site organizations.",
  routes: {
    home: "/",
    login: "/login",
    platform: "/platform",
    workspace: "/workspace",
  },
} as const;

export type AppConfig = typeof appConfig;
