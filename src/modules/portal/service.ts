import type { PrismaClient } from "@/generated/prisma/client";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";

/**
 * Staff portal, read-only. A signed-in member sees only their own employee
 * record: the one linked to their membership. No other employee is reachable.
 * Salary is included only when the caller also holds compensation:view.
 */
export async function getOwnEmployeeRecord(db: PrismaClient, ctx: TenantContext) {
  const scoped = tenantDb(db, ctx);
  const employee = await scoped.employee.findFirst({
    where: { membershipId: ctx.membershipId },
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      middleName: true,
      lastName: true,
      email: true,
      phone: true,
      secondaryPhone: true,
      address: true,
      emergencyContactName: true,
      emergencyContactPhone: true,
      emergencyContactRelation: true,
      employmentType: true,
      employmentStatus: true,
      hireDate: true,
      portalAccessEnabled: true,
      archivedAt: true,
      jobType: { select: { name: true } },
      departmentAssignments: {
        where: { endDate: null },
        select: { isPrimary: true, department: { select: { name: true, code: true } } },
      },
    },
  });
  if (!employee || employee.archivedAt) return null;

  const salary = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW)
    ? await scoped.compensationProfile.findFirst({
        where: { employeeId: employee.id, effectiveUntil: null },
        select: { baseAmount: true, currency: true, salaryType: true },
      })
    : null;

  return { employee, salary };
}
