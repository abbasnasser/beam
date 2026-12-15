import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { oneOf, readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { setShiftTemplateStatus } from "@/modules/scheduling/service";

export async function PATCH(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/shift-templates/[templateId]">,
) {
  await connection();
  return apiHandler("PATCH /api/workspaces/[orgSlug]/shift-templates/[templateId]", async (meta) => {
    const { orgSlug, templateId } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    const status = oneOf(
      ((await readJson(request)) as Record<string, unknown>)?.status,
      ["ACTIVE", "INACTIVE"] as const,
      "status",
    );
    return setShiftTemplateStatus(db, ctx, templateId, status, meta);
  });
}
