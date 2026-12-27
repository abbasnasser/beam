import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { submitPayrollRun } from "@/modules/payroll/service";

export async function POST(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/submit">,
) {
  await connection();
  return apiHandler("POST /api/workspaces/[orgSlug]/payroll/runs/[runId]/submit", async (meta) => {
    const { orgSlug, runId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return submitPayrollRun(getDb(), ctx, runId, meta);
  });
}
