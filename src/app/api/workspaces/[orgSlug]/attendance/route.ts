import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { stringField } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { listAttendanceImports, uploadAttendanceDocument } from "@/modules/attendance/service";
import { AppError } from "@/lib/errors/app-error";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance">,
) {
  await connection();
  return apiHandler("GET /api/workspaces/[orgSlug]/attendance", async () => {
    const { orgSlug } = await params;
    const ctx = await requireApiTenantContext(orgSlug);
    const db = getDb();
    return listAttendanceImports(db, ctx);
  });
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/attendance">,
) {
  await connection();
  return apiHandler(
    "POST /api/workspaces/[orgSlug]/attendance",
    async (meta) => {
      const { orgSlug } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0)
        throw new AppError("VALIDATION_ERROR", 'Attach a file in the "file" field.');
      return uploadAttendanceDocument(
        db,
        ctx,
        {
          employeeId: stringField({ employeeId: form.get("employeeId") }, "employeeId"),
          periodYear: Number(form.get("periodYear")),
          periodMonth: Number(form.get("periodMonth")),
          fileName: file.name,
          bytes: Buffer.from(await file.arrayBuffer()),
          declaredMime: file.type || undefined,
        },
        meta,
      );
    },
    201,
  );
}
