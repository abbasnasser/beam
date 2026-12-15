import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson, stringField } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { createLeaveRequest, listLeaveRequests } from "@/modules/scheduling/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/leave-requests">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/leave-requests", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return listLeaveRequests(db, ctx);
  });
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/leave-requests">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/leave-requests",
    async (meta) => {
      const { orgSlug } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      const { employeeId, ...rest } = (await readJson(request)) as Record<string, unknown>;
      return createLeaveRequest(db, ctx, stringField({ employeeId }, "employeeId"), rest, meta);
    },
    201,
  );
}
