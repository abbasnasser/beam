import type { Prisma, PrismaClient } from "@/generated/prisma/client";

import type { TenantContext } from "./types";

/**
 * Tenant-owned models: every query on them through `tenantDb` is forced into
 * the caller's organization. Add each new tenant-owned model here.
 */
export const TENANT_SCOPED_MODELS = new Set<Prisma.ModelName>([
  "OrganizationSettings",
  "OrganizationMembership",
  "UserRole",
  "AuditLog",
  "Department",
  "JobType",
  "Employee",
  "EmployeeDepartmentAssignment",
  "EmployeeEvent",
  "CompensationProfile",
  "CompensationComponent",
  "CompensationRule",
  "EmployeeCompensationAssignment",
  "EmployeeDocument",
  "EmployeeInvitation",
  "ShiftTemplate",
  "Schedule",
  "ShiftAssignment",
  "EmployeeAvailability",
  "LeaveRequest",
  "StaffingRequirement",
  "AttendanceImport",
  "AttendanceDocument",
  "AttendanceAIJob",
  "AttendanceExtraction",
  "AttendanceExtractionRecord",
  "AttendanceReconciliation",
  "AttendanceRecord",
  "AttendanceDiscrepancy",
  "AttendanceCorrection",
  "AttendanceApproval",
  "ScheduleApproval",
  "ScheduleGenerationJob",
  "PayrollSettings",
  "PayrollRun",
  "PayrollItem",
  "PayrollLine",
  "PayrollAdjustment",
  "PayrollApproval",
]);

type Args = { where?: Record<string, unknown>; data?: unknown; create?: Record<string, unknown> };

const WHERE_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
]);

/**
 * ANDs the tenant filter onto whatever the caller asked for. The caller's own
 * conditions (even an `organizationId` naming another tenant) are kept, so a
 * cross-tenant filter matches nothing instead of being silently rewritten.
 */
function withTenantFilter(where: Record<string, unknown> | undefined, organizationId: string) {
  const existing = where?.AND;
  const and = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
  return { ...where, AND: [...and, { organizationId }] };
}

/**
 * Returns a Prisma client whose queries on tenant-owned models are scoped to
 * `ctx.organizationId`:
 * - reads, updates and deletes get `organizationId` ANDed into `where`;
 * - creates get `organizationId` forced onto the data (overriding any value
 *   the caller supplied).
 *
 * This is the application-level isolation layer. PostgreSQL RLS (see
 * `withTenantTransaction`) is the planned second layer.
 */
export function tenantDb(db: PrismaClient, ctx: Pick<TenantContext, "organizationId">) {
  const organizationId = ctx.organizationId;

  return db.$extends({
    name: "tenant-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model as Prisma.ModelName)) {
            return query(args);
          }
          const scoped = { ...(args as Args) };

          if (WHERE_OPERATIONS.has(operation)) {
            scoped.where = withTenantFilter(scoped.where, organizationId);
          } else if (operation === "create") {
            scoped.data = { ...(scoped.data as Record<string, unknown>), organizationId };
          } else if (operation === "createMany" || operation === "createManyAndReturn") {
            const rows = Array.isArray(scoped.data) ? scoped.data : [scoped.data];
            scoped.data = rows.map((row: Record<string, unknown>) => ({ ...row, organizationId }));
          } else if (operation === "upsert") {
            scoped.where = withTenantFilter(scoped.where, organizationId);
            scoped.create = { ...scoped.create, organizationId };
          }

          return query(scoped as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;

/**
 * Runs `fn` in an interactive transaction with the PostgreSQL setting
 * `app.current_organization_id` set for that transaction only
 * (`set_config(..., true)`), which is what Row-Level Security policies read.
 * Transaction-local scope is required: pooled connections are shared between
 * requests, so a session-level SET would leak to other tenants.
 */
export async function withTenantTransaction<T>(
  db: PrismaClient,
  ctx: Pick<TenantContext, "organizationId">,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${ctx.organizationId}, true)`;
    return fn(tx);
  });
}
