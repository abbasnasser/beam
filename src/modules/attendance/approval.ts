import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { z } from "zod";

import { parseOrThrow } from "@/lib/validation";

/**
 * Review and approval of attendance reconciliations. Clerks resolve discrepancies and
 * submit; a different approver approves or returns with a reason. Payroll reads only
 * APPROVED records through getApprovedAttendanceForPayroll.
 */

const reasonSchema = z.object({
  reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(500),
});
const notesSchema = z.object({
  notes: z.string().trim().min(3, "Give a note of at least 3 characters.").max(500),
});

type Scoped = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

async function loadReconciliation(scoped: Scoped | ReturnType<typeof tenantDb>, id: string) {
  const rec = await scoped.attendanceReconciliation.findFirst({ where: { id } });
  if (!rec) throw new AppError("NOT_FOUND", "Reconciliation not found.");
  return rec;
}

export async function getReconciliationReview(
  db: PrismaClient,
  ctx: TenantContext,
  reconciliationId: string,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW);
  const scoped = tenantDb(db, ctx);
  const rec = await loadReconciliation(scoped, reconciliationId);
  const records = await scoped.attendanceRecord.findMany({
    where: { reconciliationId },
    include: { discrepancies: true },
    orderBy: { workDate: "asc" },
  });
  const approvals = await scoped.attendanceApproval.findMany({
    where: { reconciliationId },
    orderBy: { createdAt: "asc" },
  });
  const importRow = await scoped.attendanceImport.findFirst({
    where: { id: rec.attendanceImportId },
    include: {
      documents: {
        select: {
          id: true,
          originalFileName: true,
          mimeType: true,
          fileSize: true,
          checksum: true,
          uploadedAt: true,
        },
      },
      extractions: {
        orderBy: { extractionVersion: "desc" },
        take: 1,
        select: { extractionVersion: true, normalizedResult: true, confidenceSummary: true, createdAt: true },
      },
    },
  });
  return { reconciliation: rec, import: importRow, records, approvals };
}

export async function resolveDiscrepancy(
  db: PrismaClient,
  ctx: TenantContext,
  discrepancyId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_REVIEW);
  const input = parseOrThrow(notesSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const d = await scoped.attendanceDiscrepancy.findFirst({
      where: { id: discrepancyId },
      include: { attendanceRecord: { select: { reconciliationId: true } } },
    });
    if (!d) throw new AppError("NOT_FOUND", "Discrepancy not found.");
    const rec = await loadReconciliation(scoped, d.attendanceRecord.reconciliationId);
    if (rec.status === "APPROVED" || rec.status === "PENDING_APPROVAL")
      throw new AppError("CONFLICT", "This reconciliation is locked for approval.");
    const updated = await scoped.attendanceDiscrepancy.update({
      where: { id: discrepancyId },
      data: { resolutionStatus: "RESOLVED", resolutionNotes: input.notes },
    });
    await recordAudit(scoped, {
      action: "attendance.discrepancy_resolved",
      entityType: "attendance_reconciliation",
      entityId: rec.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { discrepancyId, type: d.type },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function submitReconciliation(
  db: PrismaClient,
  ctx: TenantContext,
  reconciliationId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_REVIEW);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const rec = await loadReconciliation(scoped, reconciliationId);
    if (!["IMPORTED", "UNDER_REVIEW", "RETURNED"].includes(rec.status))
      throw new AppError("CONFLICT", "Only reconciliations under review can be submitted.");
    const open = await scoped.attendanceDiscrepancy.count({
      where: { resolutionStatus: "OPEN", severity: "REVIEW", attendanceRecord: { reconciliationId } },
    });
    if (open > 0)
      throw new AppError(
        "CONFLICT",
        `${open} discrepancies still need review. Resolve them before submitting.`,
      );
    const updated = await scoped.attendanceReconciliation.update({
      where: { id: reconciliationId },
      data: { status: "PENDING_APPROVAL", submittedById: ctx.userId, returnedReason: null },
    });
    await scoped.attendanceRecord.updateMany({
      where: { reconciliationId },
      data: { status: "PENDING_APPROVAL" },
    });
    await scoped.attendanceApproval.create({
      data: {
        organizationId: ctx.organizationId,
        reconciliationId,
        action: "SUBMITTED",
        performedById: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "attendance.submitted",
      entityType: "attendance_reconciliation",
      entityId: reconciliationId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {},
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function approveReconciliation(
  db: PrismaClient,
  ctx: TenantContext,
  reconciliationId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_APPROVE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const rec = await loadReconciliation(scoped, reconciliationId);
    if (rec.status !== "PENDING_APPROVAL")
      throw new AppError("CONFLICT", "Only submitted reconciliations can be approved.");
    if (rec.submittedById === ctx.userId)
      throw new AppError("FORBIDDEN", "Separation of duties: the clerk who submitted cannot approve.");
    const updated = await scoped.attendanceReconciliation.update({
      where: { id: reconciliationId },
      data: { status: "APPROVED", approvedById: ctx.userId, approvedAt: new Date() },
    });
    await scoped.attendanceRecord.updateMany({ where: { reconciliationId }, data: { status: "APPROVED" } });
    await scoped.attendanceApproval.create({
      data: {
        organizationId: ctx.organizationId,
        reconciliationId,
        action: "APPROVED",
        performedById: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "attendance.approved",
      entityType: "attendance_reconciliation",
      entityId: reconciliationId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { scheduleId: rec.scheduleId, scheduleVersion: rec.scheduleVersion },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function returnReconciliation(
  db: PrismaClient,
  ctx: TenantContext,
  reconciliationId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_APPROVE);
  const input = parseOrThrow(reasonSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const rec = await loadReconciliation(scoped, reconciliationId);
    if (rec.status !== "PENDING_APPROVAL")
      throw new AppError("CONFLICT", "Only submitted reconciliations can be returned.");
    const updated = await scoped.attendanceReconciliation.update({
      where: { id: reconciliationId },
      data: { status: "RETURNED", returnedReason: input.reason },
    });
    await scoped.attendanceRecord.updateMany({ where: { reconciliationId }, data: { status: "RETURNED" } });
    await scoped.attendanceApproval.create({
      data: {
        organizationId: ctx.organizationId,
        reconciliationId,
        action: "RETURNED",
        performedById: ctx.userId,
        reason: input.reason,
      },
    });
    await recordAudit(scoped, {
      action: "attendance.returned",
      entityType: "attendance_reconciliation",
      entityId: reconciliationId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {},
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

/** What makes an attendance record usable by payroll. */
const approvedForPeriod = (year: number, month: number) => ({
  status: "APPROVED" as const,
  reconciliation: {
    status: "APPROVED" as const,
    attendanceImport: { periodYear: year, periodMonth: month, cancelledAt: null },
  },
});

/**
 * Approved attendance of every employee for one month, for a payroll calculation.
 * Runs inside the payroll transaction; the payroll service checks the caller's permission.
 */
export async function listApprovedAttendanceForPeriod(scoped: Scoped, year: number, month: number) {
  return scoped.attendanceRecord.findMany({
    where: approvedForPeriod(year, month),
    select: {
      employeeId: true,
      reconciliationId: true,
      scheduleAssignmentId: true,
      workDate: true,
      clockIn: true,
      clockOut: true,
      lateMinutes: true,
      earlyDepartureMinutes: true,
      overtimeCandidateMinutes: true,
      scheduleAssignment: { select: { paidMinutes: true } },
    },
    orderBy: [{ workDate: "asc" }, { id: "asc" }],
  });
}

/**
 * Attendance one employee can be paid for: APPROVED reconciliations of non-cancelled imports.
 * Drafts, AI extraction records and unapproved records never appear here.
 */
export async function getApprovedAttendanceForPayroll(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  year: number,
  month: number,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW);
  const scoped = tenantDb(db, ctx);
  const records = await scoped.attendanceRecord.findMany({
    where: { employeeId, ...approvedForPeriod(year, month) },
    include: {
      reconciliation: {
        select: {
          id: true,
          scheduleId: true,
          scheduleVersion: true,
          approvedAt: true,
          attendanceImportId: true,
        },
      },
    },
    orderBy: { workDate: "asc" },
  });
  return records.map((r) => ({
    workDate: r.workDate.toISOString().slice(0, 10),
    clockIn: r.clockIn,
    clockOut: r.clockOut,
    actualMinutes: r.actualMinutes ?? 0,
    scheduledMinutes: r.scheduledMinutes ?? 0,
    lateMinutes: r.lateMinutes,
    earlyDepartureMinutes: r.earlyDepartureMinutes,
    overtimeCandidateMinutes: r.overtimeCandidateMinutes,
    scheduleAssignmentId: r.scheduleAssignmentId,
    reconciliationId: r.reconciliationId,
    scheduleId: r.reconciliation.scheduleId,
    scheduleVersion: r.reconciliation.scheduleVersion,
    attendanceImportId: r.reconciliation.attendanceImportId,
    approvedAt: r.reconciliation.approvedAt,
  }));
}

/** Review data for an import: its latest reconciliation, records, discrepancies and approval history. */
export async function getImportReview(db: PrismaClient, ctx: TenantContext, importId: string) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW);
  const scoped = tenantDb(db, ctx);
  const imp = await scoped.attendanceImport.findFirst({ where: { id: importId } });
  if (!imp) throw new AppError("NOT_FOUND", "Attendance import not found.");
  const reconciliation = await scoped.attendanceReconciliation.findFirst({
    where: { attendanceImportId: importId },
    orderBy: { createdAt: "desc" },
  });
  const review = reconciliation ? await getReconciliationReview(db, ctx, reconciliation.id) : null;
  return { import: imp, review };
}
