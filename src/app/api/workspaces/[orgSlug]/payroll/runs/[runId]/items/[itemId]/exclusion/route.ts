import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { excludeFromPayroll, includeInPayroll } from "@/modules/payroll/service";

export async function PUT(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/exclusion">,
) {
  await connection();
  return apiHandler(
    "PUT /api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/exclusion",
    async (meta) => {
      const { orgSlug, runId, itemId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      return excludeFromPayroll(getDb(), ctx, runId, itemId, await readJson(request), meta);
    },
  );
}

export async function DELETE(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/exclusion">,
) {
  await connection();
  return apiHandler(
    "DELETE /api/workspaces/[orgSlug]/payroll/runs/[runId]/items/[itemId]/exclusion",
    async (meta) => {
      const { orgSlug, runId, itemId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      return includeInPayroll(getDb(), ctx, runId, itemId, meta);
    },
  );
}
