import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { addPayrollAdjustment } from "@/modules/payroll/service";

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/adjustments">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/adjustments",
    async (meta) => {
      const { orgSlug, runId, itemId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      return addPayrollAdjustment(getDb(), ctx, runId, itemId, await readJson(request), meta);
    },
    201,
  );
}
