import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";

import { requireApiUser, requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";

import { resolveTenantContext } from "./resolve";
import type { TenantContext } from "./types";

/**
 * For pages and layouts under /workspace/[orgSlug]: redirects anonymous users
 * to login and renders 404 for anyone without an active membership.
 * Memoized per request.
 */
export const getTenantContext = cache(async (organizationSlug: string): Promise<TenantContext> => {
  const user = await requireUser();
  try {
    return await resolveTenantContext(getDb(), user, organizationSlug);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") {
      notFound();
    }
    throw error;
  }
});

/** For route handlers and server actions: throws AppErrors instead. */
export async function requireApiTenantContext(organizationSlug: string): Promise<TenantContext> {
  const user = await requireApiUser();
  return resolveTenantContext(getDb(), user, organizationSlug);
}
