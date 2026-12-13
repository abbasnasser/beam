import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { newStorageKey, readFileBytes, saveFile } from "@/lib/storage/local-storage";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";

import { type AttendanceAIProvider } from "./ai-provider";
import { aiPunchesToEngine, analyzeAttendance, type AnalysisContext } from "./ai-analysis";
import { parseCsv } from "./csv-parser";
import { mapColumns, punchesFromCsv } from "./csv-punches";
import { validateAttendanceFile } from "./file-validation";
import { DEFAULT_CONFIG, dayIn, reconcile, type ScheduledShift } from "./reconcile";
import { monthDays } from "@/modules/scheduling/time";

/**
 * Attendance import service. Upload creates an import and a queued analysis job.
 * The worker (processAttendanceJob) does the analysis and writes a reconciliation.
 * Nothing here marks attendance approved; approval is a separate step.
 */

const EXTENSION: Record<string, string> = { jpeg: "jpg", png: "png", csv: "csv" };
const SUPPORTED_NOW = new Set(["jpeg", "png", "csv"]);

export async function uploadAttendanceDocument(
  db: PrismaClient,
  ctx: TenantContext,
  args: {
    employeeId: string;
    periodYear: number;
    periodMonth: number;
    fileName: string;
    bytes: Buffer;
    declaredMime?: string;
  },
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_UPLOAD);
  if (!Number.isInteger(args.periodYear) || args.periodYear < 2000 || args.periodYear > 2100) {
    throw new AppError("VALIDATION_ERROR", "Choose a valid year.");
  }
  if (!Number.isInteger(args.periodMonth) || args.periodMonth < 1 || args.periodMonth > 12) {
    throw new AppError("VALIDATION_ERROR", "Choose a valid month.");
  }
  const scoped = tenantDb(db, ctx);
  const employee = await scoped.employee.findFirst({ where: { id: args.employeeId }, select: { id: true } });
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");

  const file = validateAttendanceFile({
    bytes: args.bytes,
    fileName: args.fileName,
    declaredMime: args.declaredMime,
  });
  if (!file.ok) throw new AppError("VALIDATION_ERROR", file.message, { details: { code: file.code } });
  if (!SUPPORTED_NOW.has(file.info.kind)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "PDF and Excel attendance files are not supported yet. Upload a JPG, PNG or CSV.",
    );
  }

  const live = await scoped.attendanceImport.findFirst({
    where: {
      employeeId: args.employeeId,
      periodYear: args.periodYear,
      periodMonth: args.periodMonth,
      cancelledAt: null,
    },
    select: { id: true },
  });
  if (live)
    throw new AppError("CONFLICT", "An attendance import already exists for this employee and month.");

  const storageKey = newStorageKey(EXTENSION[file.info.kind] ?? "bin");
  await saveFile(storageKey, args.bytes);

  return scoped.$transaction(async (tx) => {
    const imported = await tx.attendanceImport.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: args.employeeId,
        periodYear: args.periodYear,
        periodMonth: args.periodMonth,
        status: "QUEUED",
        uploadedById: ctx.userId,
      },
    });
    await tx.attendanceDocument.create({
      data: {
        organizationId: ctx.organizationId,
        attendanceImportId: imported.id,
        originalFileName: args.fileName.slice(0, 200),
        storageKey,
        mimeType: file.info.mimeType,
        fileSize: file.info.sizeBytes,
        checksum: file.info.checksum,
        pageCount: file.info.pageCount,
      },
    });
    const job = await tx.attendanceAIJob.create({
      data: {
        organizationId: ctx.organizationId,
        attendanceImportId: imported.id,
        provider: file.info.kind === "csv" ? "deterministic" : "deepseek",
        model: file.info.kind === "csv" ? "csv-parser" : "deepseek-flash",
        status: "QUEUED",
      },
    });
    await recordAudit(tx, {
      action: "attendance.uploaded",
      entityType: "attendance_import",
      entityId: imported.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {
        employeeId: args.employeeId,
        periodYear: args.periodYear,
        periodMonth: args.periodMonth,
        kind: file.info.kind,
        checksum: file.info.checksum,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return { importId: imported.id, jobId: job.id };
  });
}

/**
 * Runs one queued job. Called by the worker, not by a request. Uses explicit organizationId
 * filters because the worker has no request context.
 */
export async function processAttendanceJob(
  db: PrismaClient,
  jobId: string,
  provider: AttendanceAIProvider,
): Promise<{ status: "COMPLETED" | "FAILED"; error: string | null }> {
  // Atomic claim: only one worker can move a job from QUEUED to PROCESSING.
  const claimed = await db.attendanceAIJob.updateMany({
    where: { id: jobId, status: "QUEUED" },
    data: { status: "PROCESSING", attempts: { increment: 1 }, startedAt: new Date() },
  });
  if (claimed.count === 0) return { status: "FAILED", error: "Job is not queued." };
  const job = await db.attendanceAIJob.findUniqueOrThrow({ where: { id: jobId } });
  const orgId = job.organizationId;
  const imported = await db.attendanceImport.findFirstOrThrow({
    where: { id: job.attendanceImportId, organizationId: orgId },
  });
  const document = await db.attendanceDocument.findFirstOrThrow({
    where: { attendanceImportId: imported.id, organizationId: orgId },
  });
  const fail = async (message: string, importStatus: "FAILED" | "REVIEW_REQUIRED" = "FAILED") => {
    await db.attendanceAIJob.update({
      where: { id: jobId },
      data: { status: "FAILED", errorMessage: message, completedAt: new Date() },
    });
    await db.attendanceImport.update({ where: { id: imported.id }, data: { status: importStatus } });
    return { status: "FAILED" as const, error: message };
  };

  // Published schedule for this employee and period. Drafts never count.
  const days = monthDays(imported.periodYear, imported.periodMonth);
  const monthStart = new Date(`${days[0]}T00:00:00Z`);
  const monthEnd = new Date(`${days[days.length - 1]}T00:00:00Z`);
  const assignments = await db.shiftAssignment.findMany({
    where: {
      organizationId: orgId,
      employeeId: imported.employeeId,
      schedule: {
        status: "PUBLISHED",
        year: imported.periodYear,
        month: imported.periodMonth,
        organizationId: orgId,
      },
    },
    include: { schedule: { select: { id: true, version: true, publishedAt: true } } },
    orderBy: { startsAt: "asc" },
  });
  const scheduleIds = new Set(assignments.map((a) => a.schedule.id));
  if (scheduleIds.size === 0)
    return fail("No published schedule exists for this employee and period.", "REVIEW_REQUIRED");
  if (scheduleIds.size > 1)
    return fail("More than one published schedule covers this employee for this period.", "REVIEW_REQUIRED");
  const schedule = assignments[0]!.schedule;

  const settings = await db.organizationSettings.findFirst({
    where: { organizationId: orgId },
    select: { scheduleTimeZone: true },
  });
  const timeZone = settings?.scheduleTimeZone ?? "UTC";
  const leaveRows = await db.leaveRequest.findMany({
    where: {
      organizationId: orgId,
      employeeId: imported.employeeId,
      status: "APPROVED",
      startDate: { lte: monthEnd },
      endDate: { gte: monthStart },
    },
    select: { startDate: true, endDate: true },
  });
  const leave = leaveRows.map((l) => ({
    startDate: l.startDate.toISOString().slice(0, 10),
    endDate: l.endDate.toISOString().slice(0, 10),
  }));
  const shifts: ScheduledShift[] = assignments.map((a) => ({
    assignmentId: a.id,
    scheduleId: a.schedule.id,
    scheduleVersion: a.schedule.version,
    workDate: a.workDate.toISOString().slice(0, 10),
    startsAt: a.startsAt,
    endsAt: a.endsAt,
  }));

  // Extraction: deterministic for CSV, model-assisted for images.
  let raw: string | null = null;
  let normalized: unknown = null;
  let punches;
  let extractionWarnings: string[] = [];
  if (document.mimeType === "text/csv") {
    const text = (await readFileBytes(document.storageKey)).toString("utf8");
    const parsed = parseCsv(text);
    const mapped = mapColumns(parsed.headers);
    if (!mapped.ok) return fail(mapped.message, "REVIEW_REQUIRED");
    const extracted = punchesFromCsv(parsed, mapped.map, timeZone);
    punches = extracted.punches;
    extractionWarnings = [...parsed.warnings, ...extracted.warnings];
    normalized = {
      source: "csv",
      punches: extracted.punches.map((p) => ({ id: p.id, at: p.at.toISOString(), sourceRef: p.sourceRef })),
    };
  } else {
    const bytes = await readFileBytes(document.storageKey);
    const context: AnalysisContext = {
      periodYear: imported.periodYear,
      periodMonth: imported.periodMonth,
      timeZone,
      scheduledDays: days,
      shifts: shifts.map((s) => ({
        assignmentId: s.assignmentId,
        workDate: s.workDate,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
      })),
      leave,
      tolerance: {
        graceMinutes: DEFAULT_CONFIG.graceMinutes,
        overtimeThresholdMinutes: DEFAULT_CONFIG.overtimeThresholdMinutes,
      },
    };
    const mime = document.mimeType === "image/png" ? "image/png" : "image/jpeg";
    const outcome = await analyzeAttendance({
      provider,
      context,
      image: { mimeType: mime, base64: bytes.toString("base64") },
    });
    await db.attendanceAIJob.update({
      where: { id: jobId },
      data: { provider: provider.name, model: provider.model },
    });
    if (!outcome.ok || !outcome.normalized) return fail(outcome.error ?? "Analysis failed.");
    raw = outcome.raw;
    normalized = outcome.normalized;
    punches = aiPunchesToEngine(outcome.normalized, timeZone);
    extractionWarnings = [
      ...outcome.normalized.warnings,
      ...outcome.normalized.rejected.map((r) => `${r.workDate ?? "?"}: ${r.reason}`),
    ];
  }

  const result = reconcile({ scheduleDays: days, shifts, punches, leave, timeZone });
  const needsReview = result.findings.some((f) => f.needsReview) || extractionWarnings.length > 0;

  await db.$transaction(async (tx) => {
    const lastExtraction = await tx.attendanceExtraction.findFirst({
      where: { attendanceImportId: imported.id, organizationId: orgId },
      orderBy: { extractionVersion: "desc" },
      select: { extractionVersion: true },
    });
    const extraction = await tx.attendanceExtraction.create({
      data: {
        organizationId: orgId,
        attendanceImportId: imported.id,
        jobId,
        extractionVersion: (lastExtraction?.extractionVersion ?? 0) + 1,
        rawResponse: raw === null ? undefined : { content: raw },
        normalizedResult: normalized as object,
        confidenceSummary: {
          punches: punches.length,
          minConfidence: punches.length ? Math.min(...punches.map((p) => p.confidence)) : null,
          warnings: extractionWarnings,
        },
      },
    });
    for (const p of punches) {
      const day = dayIn(p.at, timeZone);
      await tx.attendanceExtractionRecord.create({
        data: {
          organizationId: orgId,
          extractionId: extraction.id,
          workDate: new Date(`${day}T00:00:00Z`),
          clockIn: null,
          clockOut: null,
          punches: [{ at: p.at.toISOString(), sourceRef: p.sourceRef }],
          confidence: p.confidence,
          sourcePage: null,
          sourceRow: null,
          uncertaintyNotes: null,
        },
      });
    }

    const reconciliation = await tx.attendanceReconciliation.create({
      data: {
        organizationId: orgId,
        attendanceImportId: imported.id,
        employeeId: imported.employeeId,
        scheduleId: schedule.id,
        scheduleVersion: schedule.version,
        schedulePublishedAt: schedule.publishedAt,
        analysisSnapshot: JSON.parse(
          JSON.stringify({
            shifts: shifts.map((s) => ({
              assignmentId: s.assignmentId,
              workDate: s.workDate,
              startsAt: s.startsAt.toISOString(),
              endsAt: s.endsAt.toISOString(),
            })),
            leave,
            timeZone,
            config: DEFAULT_CONFIG,
          }),
        ),
        analysisVersion: 1,
        status: needsReview || document.mimeType !== "text/csv" ? "UNDER_REVIEW" : "IMPORTED", // AI-sourced results always need clerk review
      },
    });

    for (const comparison of result.shifts) {
      const record = await tx.attendanceRecord.create({
        data: {
          organizationId: orgId,
          employeeId: imported.employeeId,
          attendanceImportId: imported.id,
          reconciliationId: reconciliation.id,
          scheduleAssignmentId: comparison.assignmentId,
          workDate: new Date(`${comparison.workDate}T00:00:00Z`),
          clockIn: comparison.clockIn ? new Date(comparison.clockIn.at) : null,
          clockOut: comparison.clockOut ? new Date(comparison.clockOut.at) : null,
          scheduledMinutes: Math.round(
            (new Date(comparison.scheduledEnd).getTime() - new Date(comparison.scheduledStart).getTime()) /
              60000,
          ),
          actualMinutes:
            comparison.clockIn && comparison.clockOut
              ? Math.round(
                  (new Date(comparison.clockOut.at).getTime() - new Date(comparison.clockIn.at).getTime()) /
                    60000,
                )
              : null,
          lateMinutes: comparison.lateMinutes,
          earlyDepartureMinutes: comparison.earlyDepartureMinutes,
          overtimeCandidateMinutes: comparison.overtimeMinutes,
          status: "IMPORTED",
        },
      });
      for (const f of comparison.findings) {
        if (f.code === "MATCHED") continue;
        await tx.attendanceDiscrepancy.create({
          data: {
            organizationId: orgId,
            attendanceRecordId: record.id,
            type: f.code,
            severity: f.needsReview ? "REVIEW" : "INFO",
            description: f.explanation,
          },
        });
      }
    }
    for (const f of result.findings.filter((x) => x.assignmentId === null)) {
      const record = await tx.attendanceRecord.create({
        data: {
          organizationId: orgId,
          employeeId: imported.employeeId,
          attendanceImportId: imported.id,
          reconciliationId: reconciliation.id,
          scheduleAssignmentId: null,
          workDate: new Date(`${f.workDate}T00:00:00Z`),
          status: "IMPORTED",
        },
      });
      await tx.attendanceDiscrepancy.create({
        data: {
          organizationId: orgId,
          attendanceRecordId: record.id,
          type: f.code,
          severity: "REVIEW",
          description: f.explanation,
        },
      });
    }

    await tx.attendanceAIJob.update({
      where: { id: jobId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    await tx.attendanceImport.update({
      where: { id: imported.id },
      data: { status: needsReview ? "REVIEW_REQUIRED" : "EXTRACTION_COMPLETED" },
    });
    await recordAudit(tx, {
      action: "attendance.analysis_completed",
      entityType: "attendance_import",
      entityId: imported.id,
      organizationId: orgId,
      actorUserId: null,
      metadata: {
        jobId,
        extractionVersion: (lastExtraction?.extractionVersion ?? 0) + 1,
        scheduleId: schedule.id,
        scheduleVersion: schedule.version,
        needsReview,
      },
    });
  });
  return { status: "COMPLETED", error: null };
}

export async function listAttendanceImports(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW);
  return tenantDb(db, ctx).attendanceImport.findMany({
    include: {
      employee: { select: { firstName: true, lastName: true, employeeNumber: true } },
      reconciliations: {
        select: { id: true, status: true, scheduleVersion: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}
