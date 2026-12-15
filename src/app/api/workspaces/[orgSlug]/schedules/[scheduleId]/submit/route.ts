import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { submitSchedule } from "@/modules/scheduling/service";

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules/[scheduleId]/submit">,
) {
  await connection();
  return apiHandler("POST /api/workspaces/[orgSlug]/schedules/[scheduleId]/submit", async (meta) => {
    const { orgSlug, scheduleId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return submitSchedule(db, ctx, scheduleId, await readJson(request), meta);
  });
}
