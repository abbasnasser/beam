import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { returnReconciliation } from "@/modules/attendance/approval";

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/return">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/return",
    async (meta) => {
      const { orgSlug, reconciliationId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return returnReconciliation(db, ctx, reconciliationId, await readJson(request), meta);
    },
  );
}
