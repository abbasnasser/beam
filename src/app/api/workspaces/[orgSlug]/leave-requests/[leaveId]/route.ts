import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { oneOf, readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { decideLeaveRequest } from "@/modules/scheduling/service";

export async function PATCH(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/leave-requests/[leaveId]">,
) {
  await connection();
  return apiHandler("PATCH /api/workspaces/[orgSlug]/leave-requests/[leaveId]", async (meta) => {
    const { orgSlug, leaveId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    const decision = oneOf(
      ((await readJson(request)) as Record<string, unknown>)?.decision,
      ["APPROVED", "REJECTED"] as const,
      "decision",
    );
    return decideLeaveRequest(db, ctx, leaveId, decision, meta);
  });
}
