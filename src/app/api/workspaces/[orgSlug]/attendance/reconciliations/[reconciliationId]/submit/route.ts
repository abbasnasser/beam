import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { submitReconciliation } from "@/modules/attendance/approval";

export async function POST(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/submit">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/submit",
    async (meta) => {
      const { orgSlug, reconciliationId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return submitReconciliation(db, ctx, reconciliationId, meta);
    },
  );
}
