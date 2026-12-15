import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { createShiftTemplate, listShiftTemplates } from "@/modules/scheduling/service";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/shift-templates">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/shift-templates", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return listShiftTemplates(db, ctx);
  });
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/shift-templates">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/shift-templates",
    async (meta) => {
      const { orgSlug } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return createShiftTemplate(db, ctx, await readJson(request), meta);
    },
    201,
  );
}
