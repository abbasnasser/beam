import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { getAuth } from "./auth";
import { loadAuthenticatedUser } from "./principal";
import type { AuthenticatedUser, RequestMeta } from "./types";

/**
 * Data access layer for the current caller. The ONLY way feature code learns
 * who is calling. Reads the session cookie, validates it against the
 * `sessions` table and re-checks the account status on every request.
 * Memoized per request with React `cache`.
 *
 * With Cache Components, callers must render behind a <Suspense> boundary.
 */
export const getCurrentUser = cache(async (): Promise<AuthenticatedUser | null> => {
  // Read request headers first: during prerendering this suspends before any
  // configuration (secrets, database) is touched.
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) {
    return null;
  }
  return loadAuthenticatedUser(getDb(), session.user.id, session.session.id);
});

/** For pages and layouts: redirects anonymous callers to the login page. */
export async function requireUser(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(appConfig.routes.login);
  }
  return user;
}

/** For route handlers and server actions: throws UNAUTHENTICATED. */
export async function requireApiUser(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  }
  return user;
}

export async function getRequestMeta(): Promise<RequestMeta> {
  const headerList = await headers();
  return {
    ipAddress: headerList.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: headerList.get("user-agent"),
  };
}
