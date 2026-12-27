import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getPayrollItem } from "@/modules/payroll/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]", async () => {
    const { orgSlug, runId, itemId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return getPayrollItem(getDb(), ctx, runId, itemId);
  });
}
