import { connection } from "next/server";

import { apiHandler } from "@/lib/api/route";
import { readJson } from "@/lib/api/params";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { removeAssignment, setAssignmentLock } from "@/modules/scheduling/service";
import { AppError } from "@/lib/errors/app-error";

export async function DELETE(
  _request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules/[scheduleId]/assignments/[assignmentId]">,
) {
  await connection();
  return apiHandler(
    "DELETE /api/workspaces/[orgSlug]/schedules/[scheduleId]/assignments/[assignmentId]",
    async (meta) => {
      const { orgSlug, assignmentId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      return removeAssignment(db, ctx, assignmentId, meta);
    },
  );
}

export async function PATCH(
  request: Request,
  { params }: RouteContext<"/api/workspaces/[orgSlug]/schedules/[scheduleId]/assignments/[assignmentId]">,
) {
  await connection();
  return apiHandler(
    "PATCH /api/workspaces/[orgSlug]/schedules/[scheduleId]/assignments/[assignmentId]",
    async (meta) => {
      const { orgSlug, assignmentId } = await params;
      const ctx = await requireApiTenantContext(orgSlug);
      const db = getDb();
      const body = (await readJson(request)) as Record<string, unknown>;
      if (typeof body.locked !== "boolean")
        throw new AppError("VALIDATION_ERROR", '"locked" must be true or false.');
      return setAssignmentLock(db, ctx, assignmentId, body.locked, meta);
    },
  );
}
