import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { getImportReview } from "@/modules/attendance/approval";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance/[importId]">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/attendance/[importId]", async () => {
    const { orgSlug, importId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return getImportReview(db, ctx, importId);
  });
}
