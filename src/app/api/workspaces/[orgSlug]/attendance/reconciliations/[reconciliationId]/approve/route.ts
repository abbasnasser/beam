import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { approveReconciliation } from "@/modules/attendance/approval";

export async function POST(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/approve">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/attendance/reconciliations/[reconciliationId]/approve",
    async (meta) => {
      const { orgSlug, reconciliationId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return approveReconciliation(db, ctx, reconciliationId, meta);
    },
  );
}
