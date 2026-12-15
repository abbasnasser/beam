import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { publishSchedule } from "@/modules/scheduling/service";

export async function POST(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules/[scheduleId]/publish">,
) {
  await connection();
  return apiHandler("POST /api/workspaces/[orgSlug]/schedules/[scheduleId]/publish", async (meta) => {
    const { orgSlug, scheduleId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return publishSchedule(db, ctx, scheduleId, meta);
  });
}
