import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { resolveDiscrepancy } from "@/modules/attendance/approval";

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance/discrepancies/[discrepancyId]/resolve">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/attendance/discrepancies/[discrepancyId]/resolve",
    async (meta) => {
      const { orgSlug, discrepancyId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return resolveDiscrepancy(db, ctx, discrepancyId, await readJson(request), meta);
    },
  );
}
