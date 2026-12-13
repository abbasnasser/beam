import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import {
  assignDepartmentManagerSchema,
  createDepartmentSchema,
  listDepartmentsQuerySchema,
  setDepartmentStatusSchema,
  updateDepartmentSchema,
} from "./schemas";

const departmentSelect = {
  id: true,
  name: true,
  code: true,
  description: true,
  status: true,
  managerEmployeeId: true,
  updatedAt: true,
  manager: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { assignments: { where: { endDate: null } } } },
} as const;

export async function listDepartments(db: PrismaClient, ctx: TenantContext, rawQuery: unknown = {}) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const query = parseOrThrow(listDepartmentsQuerySchema, rawQuery);
  const where = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" as const } },
            { code: { contains: query.search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const scoped = tenantDb(db, ctx);
  const [items, total] = await Promise.all([
    scoped.department.findMany({
      where,
      orderBy: [{ status: "asc" }, { name: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: departmentSelect,
    }),
    scoped.department.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getDepartment(db: PrismaClient, ctx: TenantContext, id: string) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const department = await tenantDb(db, ctx).department.findFirst({
    where: { id },
    select: departmentSelect,
  });
  if (!department) throw new AppError("NOT_FOUND", "Department not found.");
  return department;
}

/** Employees currently assigned to a department (open assignments only). */
export async function listDepartmentEmployees(db: PrismaClient, ctx: TenantContext, departmentId: string) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const scoped = tenantDb(db, ctx);
  const exists = await scoped.department.findFirst({ where: { id: departmentId }, select: { id: true } });
  if (!exists) throw new AppError("NOT_FOUND", "Department not found.");
  return scoped.employeeDepartmentAssignment.findMany({
    where: { departmentId, endDate: null, employee: { archivedAt: null } },
    orderBy: [{ isPrimary: "desc" }, { startDate: "asc" }],
    select: {
      isPrimary: true,
      startDate: true,
      employee: {
        select: { id: true, employeeNumber: true, firstName: true, lastName: true, employmentStatus: true },
      },
    },
  });
}

export async function createDepartment(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_CREATE);
  const input = parseOrThrow(createDepartmentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const duplicate = await scoped.department.findFirst({
      where: { code: input.code },
      select: { id: true },
    });
    if (duplicate) throw new AppError("CONFLICT", "A department with this code already exists.");

    const created = await scoped.department.create({
      data: { ...input, organizationId: ctx.organizationId },
      select: { id: true, code: true },
    });
    await recordAudit(scoped, {
      action: "department.created",
      entityType: "department",
      entityId: created.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { code: created.code, name: input.name },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function updateDepartment(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_UPDATE);
  const input = parseOrThrow(updateDepartmentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.department.findFirst({
      where: { id },
      select: { id: true, name: true, description: true },
    });
    if (!before) throw new AppError("NOT_FOUND", "Department not found.");
    const updated = await scoped.department.update({ where: { id }, data: input, select: departmentSelect });
    await recordAudit(scoped, {
      action: "department.updated",
      entityType: "department",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { before: { name: before.name }, after: { name: input.name } },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function setDepartmentStatus(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_MANAGE);
  const input = parseOrThrow(setDepartmentStatusSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.department.findFirst({ where: { id }, select: { id: true, status: true } });
    if (!before) throw new AppError("NOT_FOUND", "Department not found.");
    if (before.status === input.status) {
      throw new AppError("CONFLICT", `The department is already ${input.status.toLowerCase()}.`);
    }
    const updated = await scoped.department.update({
      where: { id },
      data: { status: input.status },
      select: departmentSelect,
    });
    await recordAudit(scoped, {
      action: "department.status_changed",
      entityType: "department",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { from: before.status, to: input.status },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function assignDepartmentManager(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_MANAGE);
  const input = parseOrThrow(assignDepartmentManagerSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.department.findFirst({
      where: { id },
      select: { id: true, managerEmployeeId: true },
    });
    if (!before) throw new AppError("NOT_FOUND", "Department not found.");

    if (input.managerEmployeeId) {
      // The manager must be a current (non-archived) employee of this organization.
      const manager = await scoped.employee.findFirst({
        where: { id: input.managerEmployeeId, archivedAt: null },
        select: { id: true },
      });
      if (!manager) throw new AppError("VALIDATION_ERROR", "Choose an active employee as the manager.");
    }

    const updated = await scoped.department.update({
      where: { id },
      data: { managerEmployeeId: input.managerEmployeeId },
      select: departmentSelect,
    });
    await recordAudit(scoped, {
      action: "department.manager_changed",
      entityType: "department",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { from: before.managerEmployeeId, to: input.managerEmployeeId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}
