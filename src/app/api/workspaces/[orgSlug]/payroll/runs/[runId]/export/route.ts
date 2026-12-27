import { connection } from "next/server";

import { getRequestMeta } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { handleRouteError } from "@/lib/errors/route-handler";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { exportPayrollRun } from "@/modules/payroll/service";

/** Downloads an approved run as CSV. Errors use the standard JSON body. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/payroll/runs/[runId]/export">,
) {
  await connection();
  try {
    const { orgSlug, runId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const { fileName, csv } = await exportPayrollRun(getDb(), ctx, runId, await getRequestMeta());
    // The byte order mark makes Excel read accented and Arabic names as UTF-8.
    return new Response(`\uFEFF${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return handleRouteError(error, { route: "GET /api/workspaces/[orgSlug]/payroll/runs/[runId]/export" });
  }
}
