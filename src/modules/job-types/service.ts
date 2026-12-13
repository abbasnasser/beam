import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import {
  createJobTypeSchema,
  listJobTypesQuerySchema,
  setJobTypeStatusSchema,
  updateJobTypeSchema,
} from "./schemas";

const jobTypeSelect = {
  id: true,
  name: true,
  code: true,
  description: true,
  defaultEmploymentType: true,
  status: true,
  updatedAt: true,
  _count: { select: { employees: { where: { archivedAt: null } } } },
} as const;

export async function listJobTypes(db: PrismaClient, ctx: TenantContext, rawQuery: unknown = {}) {
  assertTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW);
  const query = parseOrThrow(listJobTypesQuerySchema, rawQuery);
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
    scoped.jobType.findMany({
      where,
      orderBy: [{ status: "asc" }, { name: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: jobTypeSelect,
    }),
    scoped.jobType.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getJobType(db: PrismaClient, ctx: TenantContext, id: string) {
  assertTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW);
  const jobType = await tenantDb(db, ctx).jobType.findFirst({ where: { id }, select: jobTypeSelect });
  if (!jobType) throw new AppError("NOT_FOUND", "Job type not found.");
  return jobType;
}

export async function createJobType(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.JOB_TYPES_MANAGE);
  const input = parseOrThrow(createJobTypeSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const duplicate = await scoped.jobType.findFirst({ where: { code: input.code }, select: { id: true } });
    if (duplicate) throw new AppError("CONFLICT", "A job type with this code already exists.");

    const created = await scoped.jobType.create({
      data: { ...input, organizationId: ctx.organizationId },
      select: { id: true, code: true },
    });
    await recordAudit(scoped, {
      action: "job_type.created",
      entityType: "job_type",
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

export async function updateJobType(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.JOB_TYPES_MANAGE);
  const input = parseOrThrow(updateJobTypeSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.jobType.findFirst({
      where: { id },
      select: { id: true, name: true, description: true, defaultEmploymentType: true },
    });
    if (!before) throw new AppError("NOT_FOUND", "Job type not found.");
    const updated = await scoped.jobType.update({ where: { id }, data: input, select: jobTypeSelect });
    await recordAudit(scoped, {
      action: "job_type.updated",
      entityType: "job_type",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {
        before: { name: before.name, defaultEmploymentType: before.defaultEmploymentType },
        after: input,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function setJobTypeStatus(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.JOB_TYPES_MANAGE);
  const input = parseOrThrow(setJobTypeStatusSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.jobType.findFirst({ where: { id }, select: { id: true, status: true } });
    if (!before) throw new AppError("NOT_FOUND", "Job type not found.");
    const updated = await scoped.jobType.update({
      where: { id },
      data: { status: input.status },
      select: jobTypeSelect,
    });
    await recordAudit(scoped, {
      action: "job_type.status_changed",
      entityType: "job_type",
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
