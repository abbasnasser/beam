import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import {
  addDepartmentAssignmentSchema,
  changeEmploymentStatusSchema,
  changeJobTypeSchema,
  createEmployeeSchema,
  linkAccountSchema,
  listEmployeesQuerySchema,
  setPortalAccessSchema,
  transferDepartmentSchema,
  updateContactSchema,
  updateEmployeeProfileSchema,
  updateWorkforceSettingsSchema,
} from "./schemas";

type TenantTx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

// ---------------------------------------------------------------------------
// Date helpers. Employment dates are calendar days, stored as UTC midnight.
// ---------------------------------------------------------------------------

const toDay = (date: Date): string => date.toISOString().slice(0, 10);

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function todayUtc(): Date {
  return new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** Normalizes a value for change tracking so dates compare by day. */
function normalize(value: unknown): string | null {
  if (value instanceof Date) return toDay(value);
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((key) => normalize(before[key]) !== normalize(after[key]));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listEmployees(db: PrismaClient, ctx: TenantContext, rawQuery: unknown = {}) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const query = parseOrThrow(listEmployeesQuerySchema, rawQuery);

  const where = {
    archivedAt: query.archived === "true" ? { not: null } : null,
    ...(query.employmentStatus ? { employmentStatus: query.employmentStatus } : {}),
    ...(query.jobTypeId ? { jobTypeId: query.jobTypeId } : {}),
    ...(query.departmentId
      ? { departmentAssignments: { some: { departmentId: query.departmentId, endDate: null } } }
      : {}),
    ...(query.search
      ? {
          OR: [
            { firstName: { contains: query.search, mode: "insensitive" as const } },
            { lastName: { contains: query.search, mode: "insensitive" as const } },
            { employeeNumber: { contains: query.search, mode: "insensitive" as const } },
            { email: { contains: query.search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const scoped = tenantDb(db, ctx);
  const [items, total] = await Promise.all([
    scoped.employee.findMany({
      where,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        employeeNumber: true,
        firstName: true,
        lastName: true,
        email: true,
        employmentType: true,
        employmentStatus: true,
        hireDate: true,
        archivedAt: true,
        portalAccessEnabled: true,
        membershipId: true,
        jobType: { select: { id: true, name: true, code: true } },
        departmentAssignments: {
          where: { endDate: null },
          orderBy: [{ isPrimary: "desc" }, { startDate: "asc" }],
          select: { isPrimary: true, department: { select: { id: true, name: true, code: true } } },
        },
      },
    }),
    scoped.employee.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** Counts for the summary tiles on the employees page. */
export async function getWorkforceSummary(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const scoped = tenantDb(db, ctx);
  const [active, onLeave, terminated] = await Promise.all([
    scoped.employee.count({ where: { archivedAt: null, employmentStatus: "ACTIVE" } }),
    scoped.employee.count({ where: { archivedAt: null, employmentStatus: "ON_LEAVE" } }),
    scoped.employee.count({ where: { archivedAt: null, employmentStatus: "TERMINATED" } }),
  ]);
  return { active, onLeave, terminated };
}

export async function getEmployee(db: PrismaClient, ctx: TenantContext, id: string) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const employee = await tenantDb(db, ctx).employee.findFirst({
    where: { id },
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      middleName: true,
      dateOfBirth: true,
      gender: true,
      phone: true,
      secondaryPhone: true,
      email: true,
      address: true,
      emergencyContactName: true,
      emergencyContactPhone: true,
      emergencyContactRelation: true,
      hireDate: true,
      employmentType: true,
      employmentStatus: true,
      terminationDate: true,
      notes: true,
      archivedAt: true,
      portalAccessEnabled: true,
      membershipId: true,
      updatedAt: true,
      jobType: { select: { id: true, name: true, code: true } },
      membership: {
        select: { user: { select: { id: true, name: true, email: true } } },
      },
      departmentAssignments: {
        orderBy: [{ endDate: { sort: "asc", nulls: "first" } }, { startDate: "desc" }],
        select: {
          id: true,
          isPrimary: true,
          startDate: true,
          endDate: true,
          department: { select: { id: true, name: true, code: true } },
        },
      },
    },
  });
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
  return employee;
}

export async function listEmployeeHistory(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const scoped = tenantDb(db, ctx);
  const exists = await scoped.employee.findFirst({ where: { id: employeeId }, select: { id: true } });
  if (!exists) throw new AppError("NOT_FOUND", "Employee not found.");
  return scoped.employeeEvent.findMany({
    where: { employeeId },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      type: true,
      effectiveAt: true,
      fromValue: true,
      toValue: true,
      metadata: true,
      createdAt: true,
      actor: { select: { name: true } },
    },
  });
}

// ---------------------------------------------------------------------------
// Create and profile edits
// ---------------------------------------------------------------------------

/** Next working ID for the organization: prefix + zero-padded sequence. */
async function nextEmployeeNumber(tx: TenantTx, prefix: string, digits: number): Promise<string> {
  const existing = await tx.employee.findMany({
    where: { employeeNumber: { startsWith: prefix } },
    select: { employeeNumber: true },
  });
  let max = 0;
  for (const row of existing) {
    const suffix = row.employeeNumber.slice(prefix.length);
    if (/^\d+$/.test(suffix)) max = Math.max(max, Number(suffix));
  }
  return `${prefix}${String(max + 1).padStart(digits, "0")}`;
}

export async function createEmployee(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_CREATE);
  const input = parseOrThrow(createEmployeeSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const settings = await scoped.organizationSettings.findFirst({
      select: { multipleDepartmentAssignments: true, employeeNumberPrefix: true, employeeNumberDigits: true },
    });
    if (!settings) throw new AppError("NOT_FOUND", "Organization settings not found.");

    let employeeNumber = input.employeeNumber;
    if (employeeNumber) {
      const taken = await scoped.employee.findFirst({ where: { employeeNumber }, select: { id: true } });
      if (taken) throw new AppError("CONFLICT", "This employee number is already in use.");
    } else {
      employeeNumber = await nextEmployeeNumber(
        scoped,
        settings.employeeNumberPrefix,
        settings.employeeNumberDigits,
      );
    }

    if (input.jobTypeId) {
      const jobType = await scoped.jobType.findFirst({
        where: { id: input.jobTypeId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!jobType) throw new AppError("VALIDATION_ERROR", "Choose an active job type.");
    }

    if (input.primaryDepartmentId) {
      const department = await scoped.department.findFirst({
        where: { id: input.primaryDepartmentId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!department) throw new AppError("VALIDATION_ERROR", "Choose an active department.");
    }

    const { primaryDepartmentId, ...profile } = input;
    const created = await scoped.employee.create({
      data: {
        ...profile,
        organizationId: ctx.organizationId,
        employeeNumber,
        jobTypeId: input.jobTypeId ?? null,
      },
      select: { id: true, employeeNumber: true },
    });

    if (primaryDepartmentId) {
      await scoped.employeeDepartmentAssignment.create({
        data: {
          organizationId: ctx.organizationId,
          employeeId: created.id,
          departmentId: primaryDepartmentId,
          isPrimary: true,
          startDate: input.hireDate,
        },
      });
    }

    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: created.id,
        type: "CREATED",
        effectiveAt: input.hireDate,
        toValue: { employeeNumber, employmentType: input.employmentType },
        actorUserId: ctx.userId,
      },
    });

    await recordAudit(scoped, {
      action: "employee.created",
      entityType: "employee",
      entityId: created.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { employeeNumber, departmentAssigned: Boolean(primaryDepartmentId) },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

async function loadEditable(
  scoped: Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0],
  id: string,
) {
  const employee = await scoped.employee.findFirst({ where: { id } });
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
  if (employee.archivedAt) throw new AppError("CONFLICT", "Archived employees cannot be changed.");
  return employee;
}

export async function updateEmployeeProfile(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(updateEmployeeProfileSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);

    if (input.hireDate.getTime() !== before.hireDate.getTime()) {
      const earliest = await scoped.employeeDepartmentAssignment.findFirst({
        where: { employeeId: id },
        orderBy: { startDate: "asc" },
        select: { startDate: true },
      });
      if (earliest && input.hireDate.getTime() > earliest.startDate.getTime()) {
        throw new AppError("VALIDATION_ERROR", "Hire date cannot be after the first department assignment.");
      }
    }

    const fields = changedFields(before as unknown as Record<string, unknown>, input);
    if (fields.length === 0) return before;

    const updated = await scoped.employee.update({ where: { id }, data: input });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "PROFILE_UPDATED",
        effectiveAt: todayUtc(),
        metadata: { fields },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.profile_updated",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      // Field names only: the values themselves are personal data.
      metadata: { fields },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function updateContactInformation(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(updateContactSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);
    const fields = changedFields(before as unknown as Record<string, unknown>, input);
    if (fields.length === 0) return before;

    const updated = await scoped.employee.update({ where: { id }, data: input });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "CONTACT_UPDATED",
        effectiveAt: todayUtc(),
        metadata: { fields },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.contact_updated",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { fields },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Employment status
// ---------------------------------------------------------------------------

export async function changeEmploymentStatus(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(changeEmploymentStatusSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);
    if (before.employmentStatus === input.status) {
      throw new AppError("CONFLICT", "The employee already has this status.");
    }
    if (input.effectiveDate.getTime() < before.hireDate.getTime()) {
      throw new AppError("VALIDATION_ERROR", "The effective date cannot be before the hire date.");
    }

    const isTerminating = input.status === "TERMINATED";
    const open = await scoped.employeeDepartmentAssignment.findMany({
      where: { employeeId: id, endDate: null },
      select: { id: true, startDate: true },
    });
    if (isTerminating) {
      for (const assignment of open) {
        if (input.effectiveDate.getTime() <= assignment.startDate.getTime()) {
          throw new AppError(
            "VALIDATION_ERROR",
            `The termination date must be after the current department assignment started (${toDay(assignment.startDate)}).`,
          );
        }
      }
    }

    const updated = await scoped.employee.update({
      where: { id },
      data: {
        employmentStatus: input.status,
        terminationDate: isTerminating ? input.effectiveDate : null,
        // A terminated employee keeps their history; portal access is switched off, not unlinked.
        ...(isTerminating ? { portalAccessEnabled: false } : {}),
      },
    });

    if (isTerminating) {
      for (const assignment of open) {
        await scoped.employeeDepartmentAssignment.update({
          where: { id: assignment.id },
          data: { endDate: addDays(input.effectiveDate, -1), isPrimary: false },
        });
      }
    }

    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "STATUS_CHANGED",
        effectiveAt: input.effectiveDate,
        fromValue: { status: before.employmentStatus },
        toValue: { status: input.status },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.status_changed",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {
        from: before.employmentStatus,
        to: input.status,
        effectiveDate: toDay(input.effectiveDate),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export async function transferDepartment(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(transferDepartmentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await loadEditable(scoped, id);
    if (employee.employmentStatus === "TERMINATED") {
      throw new AppError("CONFLICT", "Terminated employees cannot be transferred.");
    }
    if (input.effectiveDate.getTime() < employee.hireDate.getTime()) {
      throw new AppError("VALIDATION_ERROR", "The transfer date cannot be before the hire date.");
    }

    const department = await scoped.department.findFirst({
      where: { id: input.departmentId, status: "ACTIVE" },
      select: { id: true, code: true },
    });
    if (!department) throw new AppError("VALIDATION_ERROR", "Choose an active department.");

    const openPrimary = await scoped.employeeDepartmentAssignment.findFirst({
      where: { employeeId: id, isPrimary: true, endDate: null },
      select: { id: true, departmentId: true, startDate: true, department: { select: { code: true } } },
    });
    if (openPrimary?.departmentId === input.departmentId) {
      throw new AppError("CONFLICT", "The employee is already in this department.");
    }

    const openSecondary = await scoped.employeeDepartmentAssignment.findFirst({
      where: { employeeId: id, departmentId: input.departmentId, endDate: null },
      select: { id: true },
    });
    if (openSecondary) {
      throw new AppError(
        "CONFLICT",
        "The employee is already assigned to this department as a secondary assignment.",
      );
    }

    if (openPrimary) {
      // Effective-date rule: the transfer must come after the current assignment starts.
      if (input.effectiveDate.getTime() <= openPrimary.startDate.getTime()) {
        throw new AppError(
          "VALIDATION_ERROR",
          `The transfer date must be after the current assignment started (${toDay(openPrimary.startDate)}).`,
        );
      }
      // Close the old assignment the day before the transfer, so the two never overlap.
      await scoped.employeeDepartmentAssignment.update({
        where: { id: openPrimary.id },
        data: { endDate: addDays(input.effectiveDate, -1), isPrimary: false },
      });
    }

    await scoped.employeeDepartmentAssignment.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        departmentId: input.departmentId,
        isPrimary: true,
        startDate: input.effectiveDate,
      },
    });

    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "DEPARTMENT_TRANSFERRED",
        effectiveAt: input.effectiveDate,
        fromValue: openPrimary ? { departmentCode: openPrimary.department.code } : undefined,
        toValue: { departmentCode: department.code },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.department_transferred",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { to: department.code, effectiveDate: toDay(input.effectiveDate) },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return { employeeId: id, departmentId: input.departmentId };
  });
}

/**
 * Adds a department as a secondary (or primary) assignment. Only allowed when the
 * organization has enabled multiple department assignments.
 */
export async function addDepartmentAssignment(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(addDepartmentAssignmentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await loadEditable(scoped, id);
    if (employee.employmentStatus === "TERMINATED") {
      throw new AppError("CONFLICT", "Terminated employees cannot be assigned to departments.");
    }
    const settings = await scoped.organizationSettings.findFirst({
      select: { multipleDepartmentAssignments: true },
    });
    if (!settings?.multipleDepartmentAssignments) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Multiple department assignments are disabled for this organization.",
      );
    }
    if (input.startDate.getTime() < employee.hireDate.getTime()) {
      throw new AppError("VALIDATION_ERROR", "The start date cannot be before the hire date.");
    }

    const department = await scoped.department.findFirst({
      where: { id: input.departmentId, status: "ACTIVE" },
      select: { id: true, code: true },
    });
    if (!department) throw new AppError("VALIDATION_ERROR", "Choose an active department.");

    const existing = await scoped.employeeDepartmentAssignment.findFirst({
      where: { employeeId: id, departmentId: input.departmentId, endDate: null },
      select: { id: true },
    });
    if (existing) throw new AppError("CONFLICT", "The employee is already assigned to this department.");

    if (input.isPrimary) {
      const openPrimary = await scoped.employeeDepartmentAssignment.findFirst({
        where: { employeeId: id, isPrimary: true, endDate: null },
        select: { id: true, startDate: true },
      });
      if (openPrimary) {
        // Only the primary designation moves; the old assignment stays open as secondary.
        if (input.startDate.getTime() <= openPrimary.startDate.getTime()) {
          throw new AppError(
            "VALIDATION_ERROR",
            `The primary designation can only change after the current primary assignment started (${toDay(openPrimary.startDate)}).`,
          );
        }
        await scoped.employeeDepartmentAssignment.update({
          where: { id: openPrimary.id },
          data: { isPrimary: false },
        });
      }
    }

    const created = await scoped.employeeDepartmentAssignment.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        departmentId: input.departmentId,
        isPrimary: input.isPrimary,
        startDate: input.startDate,
      },
      select: { id: true },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "DEPARTMENT_ASSIGNED",
        effectiveAt: input.startDate,
        toValue: { departmentCode: department.code, isPrimary: input.isPrimary },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.department_assigned",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { departmentCode: department.code, isPrimary: input.isPrimary },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

// ---------------------------------------------------------------------------
// Job type
// ---------------------------------------------------------------------------

/**
 * Assigns or clears the employee's job type. Job type defaults are never copied
 * over an employee's own configuration, so this changes only the link.
 */
export async function changeJobType(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(changeJobTypeSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);
    if (input.jobTypeId) {
      const jobType = await scoped.jobType.findFirst({
        where: { id: input.jobTypeId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!jobType) throw new AppError("VALIDATION_ERROR", "Choose an active job type.");
    }
    if (before.jobTypeId === input.jobTypeId) return before;

    const updated = await scoped.employee.update({ where: { id }, data: { jobTypeId: input.jobTypeId } });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "JOB_TYPE_CHANGED",
        effectiveAt: todayUtc(),
        fromValue: { jobTypeId: before.jobTypeId },
        toValue: { jobTypeId: input.jobTypeId },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.job_type_changed",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { from: before.jobTypeId, to: input.jobTypeId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Archive
// ---------------------------------------------------------------------------

/**
 * Archives an employee. Nothing is deleted: open assignments are closed, the
 * employee is removed as a department manager, and any login link is revoked.
 */
export async function archiveEmployee(db: PrismaClient, ctx: TenantContext, id: string, meta?: RequestMeta) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_ARCHIVE);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.employee.findFirst({
      where: { id },
      select: { id: true, archivedAt: true, membershipId: true },
    });
    if (!before) throw new AppError("NOT_FOUND", "Employee not found.");
    if (before.archivedAt) throw new AppError("CONFLICT", "The employee is already archived.");

    const now = todayUtc();
    const open = await scoped.employeeDepartmentAssignment.findMany({
      where: { employeeId: id, endDate: null },
      select: { id: true, startDate: true },
    });
    for (const assignment of open) {
      // Close at today, or on the start day for an assignment that starts in the future.
      const endDate = assignment.startDate.getTime() > now.getTime() ? assignment.startDate : now;
      await scoped.employeeDepartmentAssignment.update({
        where: { id: assignment.id },
        data: { endDate, isPrimary: false },
      });
    }

    await scoped.department.updateMany({
      where: { managerEmployeeId: id },
      data: { managerEmployeeId: null },
    });

    const updated = await scoped.employee.update({
      where: { id },
      data: { archivedAt: new Date(), portalAccessEnabled: false, membershipId: null },
      select: { id: true, archivedAt: true },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "ARCHIVED",
        effectiveAt: now,
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.archived",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { hadLinkedAccount: Boolean(before.membershipId) },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Employee login accounts
// ---------------------------------------------------------------------------

/**
 * Links an existing, active member of this workspace to an employee. Inviting a
 * new person is a separate flow (organization invitations) and is not part of this slice.
 */
export async function linkEmployeeAccount(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEE_ACCOUNTS_MANAGE);
  const input = parseOrThrow(linkAccountSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await loadEditable(scoped, id);
    if (employee.membershipId) {
      throw new AppError("CONFLICT", "This employee already has a linked account. Revoke it first.");
    }

    // Membership is looked up inside the caller's organization only.
    const membership = await scoped.organizationMembership.findFirst({
      where: { userId: input.userId, status: "ACTIVE", deletedAt: null },
      select: { id: true, userId: true },
    });
    if (!membership) {
      throw new AppError("NOT_FOUND", "No active member of this workspace has that account.");
    }

    const alreadyLinked = await scoped.employee.findFirst({
      where: { membershipId: membership.id },
      select: { id: true },
    });
    if (alreadyLinked) {
      throw new AppError("CONFLICT", "This account is already linked to another employee.");
    }

    const updated = await scoped.employee.update({
      where: { id },
      data: { membershipId: membership.id, portalAccessEnabled: true },
      select: { id: true, membershipId: true, portalAccessEnabled: true },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "ACCOUNT_LINKED",
        effectiveAt: todayUtc(),
        toValue: { userId: membership.userId },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.account_linked",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { userId: membership.userId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

/** Turns staff-portal access on or off without changing the link. */
export async function setEmployeePortalAccess(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEE_ACCOUNTS_MANAGE);
  const input = parseOrThrow(setPortalAccessSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);
    if (input.enabled && !before.membershipId) {
      throw new AppError("VALIDATION_ERROR", "Link an account before enabling portal access.");
    }
    if (before.portalAccessEnabled === input.enabled) return before;

    const updated = await scoped.employee.update({
      where: { id },
      data: { portalAccessEnabled: input.enabled },
      select: { id: true, portalAccessEnabled: true },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "PORTAL_ACCESS_CHANGED",
        effectiveAt: todayUtc(),
        fromValue: { enabled: before.portalAccessEnabled },
        toValue: { enabled: input.enabled },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.portal_access_changed",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { enabled: input.enabled },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

/** Removes the login link and disables portal access. The employee record is kept. */
export async function revokeEmployeeAccount(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEE_ACCOUNTS_MANAGE);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await loadEditable(scoped, id);
    if (!before.membershipId) throw new AppError("CONFLICT", "This employee has no linked account.");

    const membership = await scoped.organizationMembership.findFirst({
      where: { id: before.membershipId },
      select: { userId: true },
    });

    const updated = await scoped.employee.update({
      where: { id },
      data: { membershipId: null, portalAccessEnabled: false },
      select: { id: true, membershipId: true, portalAccessEnabled: true },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: id,
        type: "ACCOUNT_REVOKED",
        effectiveAt: todayUtc(),
        fromValue: { userId: membership?.userId ?? null },
        actorUserId: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "employee.account_revoked",
      entityType: "employee",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { userId: membership?.userId ?? null },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Workforce settings (organization configuration)
// ---------------------------------------------------------------------------

const workforceSettingsSelect = {
  multipleDepartmentAssignments: true,
  employeeNumberPrefix: true,
  employeeNumberDigits: true,
  defaultEmploymentType: true,
  updatedAt: true,
} as const;

export async function getWorkforceSettings(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const settings = await tenantDb(db, ctx).organizationSettings.findFirst({
    select: workforceSettingsSelect,
  });
  if (!settings) throw new AppError("NOT_FOUND", "Organization settings not found.");
  return settings;
}

/** Organization-level workforce defaults. Changing them never rewrites existing records. */
export async function updateWorkforceSettings(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE);
  const input = parseOrThrow(updateWorkforceSettingsSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.organizationSettings.findFirst({
      select: { id: true, ...workforceSettingsSelect },
    });
    if (!before) throw new AppError("NOT_FOUND", "Organization settings not found.");

    const updated = await scoped.organizationSettings.update({
      where: { id: before.id },
      data: input,
      select: workforceSettingsSelect,
    });
    await recordAudit(scoped, {
      action: "organization.workforce_settings_updated",
      entityType: "organization_settings",
      entityId: before.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {
        before: {
          multipleDepartmentAssignments: before.multipleDepartmentAssignments,
          employeeNumberPrefix: before.employeeNumberPrefix,
          employeeNumberDigits: before.employeeNumberDigits,
          defaultEmploymentType: before.defaultEmploymentType,
        },
        after: input,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}
