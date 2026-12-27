import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getPayrollSettings, savePayrollSettings } from "@/modules/payroll/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/settings">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/payroll/settings", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return getPayrollSettings(getDb(), ctx);
  });
}

export async function PUT(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/settings">,
) {
  await connection();
  return apiHandler("PUT /api/workspaces/[orgSlug]/payroll/settings", async (meta) => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    return savePayrollSettings(getDb(), ctx, await readJson(request), meta);
  });
}
