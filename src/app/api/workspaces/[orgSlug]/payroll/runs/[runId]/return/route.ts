import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { returnPayrollRun } from "@/modules/payroll/service";

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/return">,
) {
  await connection();
  return apiHandler("POST /api/workspaces/[orgSlug]/payroll/runs/[runId]/return", async (meta) => {
    const { orgSlug, runId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return returnPayrollRun(getDb(), ctx, runId, await readJson(request), meta);
  });
}
