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
    forgotPassword: "/forgot-password",
    resetPassword: "/reset-password",
    /** Post-login landing: lists the caller's workspaces. */
    workspaces: "/workspaces",
    platform: "/platform",
    workspace: "/workspace",
  },
} as const;

export type AppConfig = typeof appConfig;

/** Only same-site relative paths are accepted as post-login redirects. */
export function safeRedirectPath(value: string | null | undefined, fallback: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  return value;
}
