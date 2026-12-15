import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getSchedule } from "@/modules/scheduling/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules/[scheduleId]">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/schedules/[scheduleId]", async () => {
    const { orgSlug, scheduleId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return getSchedule(db, ctx, scheduleId);
  });
}
