import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { intParam, stringField } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getApprovedAttendanceForPayroll } from "@/modules/attendance/approval";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/attendance">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/payroll/attendance", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return getApprovedAttendanceForPayroll(
      db,
      ctx,
      stringField({ employeeId: new URL(request.url).searchParams.get("employeeId") }, "employeeId"),
      intParam(request.url, "year"),
      intParam(request.url, "month"),
    );
  });
}
