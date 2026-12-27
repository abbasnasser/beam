import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { createPayrollRun, listPayrollRuns } from "@/modules/payroll/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/payroll/runs", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return listPayrollRuns(getDb(), ctx);
  });
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/payroll/runs",
    async (meta) => {
      const { orgSlug } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      return createPayrollRun(getDb(), ctx, await readJson(request), meta);
    },
    201,
  );
}
