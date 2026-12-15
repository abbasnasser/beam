import "server-only";

import { getRequestMeta } from "@/lib/auth/session";
import { handleRouteError } from "@/lib/errors/route-handler";

/**
 * Shared plumbing for the workspace API route handlers. Every handler returns
 * `{ data }` on success and the standard error body on failure (see handleRouteError).
 */

/** Runs a route's work, returns `{ data }`, and maps any error to its HTTP status. */
export async function apiHandler(
  route: string,
  work: (meta: Awaited<ReturnType<typeof getRequestMeta>>) => Promise<unknown>,
  status = 200,
): Promise<Response> {
  try {
    const meta = await getRequestMeta();
    const data = await work(meta);
    return Response.json({ data }, { status });
  } catch (error) {
    return handleRouteError(error, { route });
  }
}
