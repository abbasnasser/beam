import { connection } from "next/server";

import { getRequestMeta } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { handleRouteError } from "@/lib/errors";
import { assertSameOrigin, readJsonBody } from "@/lib/security/origin";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getOrganizationSettings, updateOrganizationSettings } from "@/modules/organizations/service";

type Context = RouteContext<"/api/workspaces/[orgSlug]/settings">;

/** GET: organization settings. Requires organization.settings:read. */
export async function GET(_request: Request, { params }: Context) {
  await connection();
  try {
    const ctx = await requireApiTenantContext((await params).orgSlug);
    return Response.json({ data: await getOrganizationSettings(getDb(), ctx) });
  } catch (error) {
    return handleRouteError(error, { route: "GET /api/workspaces/[orgSlug]/settings" });
  }
}

/** PATCH: update organization settings. Requires organization.settings:update. */
export async function PATCH(request: Request, { params }: Context) {
  await connection();
  try {
    assertSameOrigin(request);
    const ctx = await requireApiTenantContext((await params).orgSlug);
    const body = await readJsonBody(request);
    const updated = await updateOrganizationSettings(getDb(), ctx, body, await getRequestMeta());
    return Response.json({ data: updated });
  } catch (error) {
    return handleRouteError(error, { route: "PATCH /api/workspaces/[orgSlug]/settings" });
  }
}
