import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { createSchedule, listSchedules } from "@/modules/scheduling/service";

export async function GET(request: Request, { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules">) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/schedules", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    const departmentId = new URL(request.url).searchParams.get("departmentId") ?? undefined;
    return listSchedules(db, ctx, departmentId);
  });
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/schedules",
    async (meta) => {
      const { orgSlug } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return createSchedule(db, ctx, await readJson(request), meta);
    },
    201,
  );
}
