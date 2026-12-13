import { connection } from "next/server";

import { getDb } from "@/lib/db";
import { handleRouteError } from "@/lib/errors";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { listMembers } from "@/modules/identity/service";

/**
 * GET: members of the organization in the URL. The slug is only a hint: the
 * caller's active membership is verified server-side, and non-members get 404.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/workspaces/[orgSlug]/members">) {
  await connection();
  try {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const members = await listMembers(getDb(), ctx);
    return Response.json({ data: members });
  } catch (error) {
    return handleRouteError(error, { route: "GET /api/workspaces/[orgSlug]/members" });
  }
}
