import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { removePayrollAdjustment } from "@/modules/payroll/service";

export async function DELETE(
  _request: Request,
  {
    params,
  }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/adjustments/[adjustmentId]">,
) {
  await connection();
  return apiHandler(
    "DELETE /api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/adjustments/[adjustmentId]",
    async (meta) => {
      const { orgSlug, runId, itemId, adjustmentId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      return removePayrollAdjustment(getDb(), ctx, runId, itemId, adjustmentId, meta);
    },
  );
}
