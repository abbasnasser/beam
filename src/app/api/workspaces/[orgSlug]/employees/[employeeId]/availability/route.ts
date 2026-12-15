import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getEmployeeAvailability, setEmployeeAvailability } from "@/modules/scheduling/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/employees/[employeeId]/availability">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/employees/[employeeId]/availability", async () => {
    const { orgSlug, employeeId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return getEmployeeAvailability(db, ctx, employeeId);
  });
}

export async function PUT(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/employees/[employeeId]/availability">,
) {
  await connection();
  return apiHandler("PUT /api/workspaces/[orgSlug]/employees/[employeeId]/availability", async (meta) => {
    const { orgSlug, employeeId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return setEmployeeAvailability(db, ctx, employeeId, await readJson(request), meta);
  });
}
