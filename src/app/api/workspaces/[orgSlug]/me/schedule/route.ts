import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { intParam } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { listMySchedule } from "@/modules/scheduling/service";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/me/schedule">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/me/schedule", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return listMySchedule(db, ctx, intParam(request.url, "year"), intParam(request.url, "month"));
  });
}
