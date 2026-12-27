import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getPayrollRun } from "@/modules/payroll/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/payroll/runs/[runId]", async () => {
    const { orgSlug, runId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return getPayrollRun(getDb(), ctx, runId);
  });
}
