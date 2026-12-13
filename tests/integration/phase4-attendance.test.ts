/**
 * Phase 4 attendance, service layer (real PostgreSQL). Uses a scripted AI provider; no network.
 * Schedules are published by setting status directly, to keep the setup short; the
 * publish workflow itself is covered in phase3-scheduling.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import { createDepartment } from "@/modules/departments/service";
import { createEmployee } from "@/modules/workforce/service";
import { addAssignment, createSchedule, createShiftTemplate } from "@/modules/scheduling/service";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
import { processAttendanceJob, uploadAttendanceDocument } from "@/modules/attendance/service";
import {
  approveReconciliation,
  getApprovedAttendanceForPayroll,
  returnReconciliation,
  submitReconciliation,
} from "@/modules/attendance/approval";
import { AiProviderError, type AttendanceAIProvider } from "@/modules/attendance/ai-provider";
import { provisionOrganization } from "@/server/services/provision-organization";

import {
  addMember,
  createSuperAdmin,
  createUser,
  principal,
  randomPassword,
  uniqueSuffix,
} from "../support/fixtures";

let db: PrismaClient;
beforeAll(() => {
  db = createPrismaClient({ connectionString: process.env.DATABASE_URL! });
});
afterAll(async () => {
  await db.$disconnect();
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("scan-body"),
]);
const CSV = (rows: string) => Buffer.from(`Date,Clock In,Clock Out\n${rows}`, "utf8");

/** Scripted provider: returns the given content on each call, or throws. */
function provider(responses: (string | Error)[]): AttendanceAIProvider {
  return {
    name: "test-provider",
    model: "test-model",
    async complete() {
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return {
        content: next ?? "",
        finishReason: "stop",
        model: "test-model",
        promptTokens: null,
        completionTokens: null,
      };
    },
  };
}
const noAi = provider([]);

async function setupOrg() {
  const superAdmin = await createSuperAdmin(db);
  const suffix = uniqueSuffix();
  const provisioned = await provisionOrganization(
    await principal(db, superAdmin.id),
    {
      name: `Clinic ${suffix}`,
      admin: { name: `Admin ${suffix}`, email: `admin-${suffix}@example.test`, password: randomPassword() },
    },
    { db },
  );
  const adminCtx = await resolveTenantContext(
    db,
    await principal(db, provisioned.adminUserId),
    provisioned.slug,
  );
  const staffUser = await createUser(db, { name: `Staff ${suffix}`, email: `staff-${suffix}@example.test` });
  await addMember(db, provisioned.organizationId, staffUser.id, "STAFF");
  const staffCtx = await resolveTenantContext(db, await principal(db, staffUser.id), provisioned.slug);
  return { organizationId: provisioned.organizationId, adminCtx, staffCtx };
}

/** One employee with a published December 2026 schedule containing a 07:00–19:00 UTC shift on 1 Dec. */
async function publishedEmployee(ctx: TenantContext, organizationId: string) {
  const dept = await createDepartment(db, ctx, {
    name: `Ward ${uniqueSuffix()}`,
    code: `W${uniqueSuffix().slice(0, 4).toUpperCase()}`,
  });
  const employee = await createEmployee(db, ctx, {
    firstName: "Ana",
    lastName: "Lopez",
    dateOfBirth: "1990-05-01",
    phone: "+961 70 000000",
    email: `ana-${uniqueSuffix()}@example.test`,
    hireDate: "2020-01-01",
    employmentType: "FULL_TIME",
    primaryDepartmentId: dept.id,
  });
  const template = await createShiftTemplate(db, ctx, {
    name: "Day",
    code: `D${uniqueSuffix().slice(0, 4).toUpperCase()}`,
    startTime: "07:00",
    endTime: "19:00",
    breakMinutes: 0,
    shiftType: "DAY",
  });
  const schedule = await createSchedule(db, ctx, { departmentId: dept.id, year: 2026, month: 12 });
  await addAssignment(db, ctx, schedule.id, {
    employeeId: employee.id,
    shiftTemplateId: template.id,
    workDate: "2026-12-01",
  });
  await db.schedule.update({
    where: { id: schedule.id },
    data: { status: "PUBLISHED", publishedAt: new Date() },
  });
  return { employee, schedule, organizationId };
}

describe("attendance upload", () => {
  it("creates an import, a document and a queued job; the original file is kept", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:02,19:04\n"),
    });
    const imported = await db.attendanceImport.findUniqueOrThrow({ where: { id: importId } });
    expect(imported.status).toBe("QUEUED");
    const doc = await db.attendanceDocument.findFirstOrThrow({ where: { attendanceImportId: importId } });
    expect(doc.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.storageKey).not.toContain("dec");
    const job = await db.attendanceAIJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe("QUEUED");
  });

  it("refuses a second live import for the same employee and month", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "a.csv",
      bytes: CSV("2026-12-01,07:00,19:00\n"),
    });
    await expect(
      uploadAttendanceDocument(db, adminCtx, {
        employeeId: employee.id,
        periodYear: 2026,
        periodMonth: 12,
        fileName: "b.csv",
        bytes: CSV("2026-12-01,07:00,19:00\n"),
      }),
    ).rejects.toSatisfy((e) => e instanceof AppError && e.code === "CONFLICT");
  });

  it("refuses an upload from a user without attendance permission", async () => {
    const { adminCtx, staffCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    await expect(
      uploadAttendanceDocument(db, staffCtx, {
        employeeId: employee.id,
        periodYear: 2026,
        periodMonth: 12,
        fileName: "a.csv",
        bytes: CSV("2026-12-01,07:00,19:00\n"),
      }),
    ).rejects.toSatisfy((e) => e instanceof AppError && e.code === "FORBIDDEN");
  });

  it("refuses an employee from another organization", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    const { employee } = await publishedEmployee(first.adminCtx, first.organizationId);
    await expect(
      uploadAttendanceDocument(db, second.adminCtx, {
        employeeId: employee.id,
        periodYear: 2026,
        periodMonth: 12,
        fileName: "a.csv",
        bytes: CSV("2026-12-01,07:00,19:00\n"),
      }),
    ).rejects.toSatisfy((e) => e instanceof AppError && e.code === "NOT_FOUND");
  });

  it("rejects a PDF for now, with a clear message", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const pdf = Buffer.from("%PDF-1.4\n3 0 obj << /Type /Page >> endobj\n%%EOF", "latin1");
    await expect(
      uploadAttendanceDocument(db, adminCtx, {
        employeeId: employee.id,
        periodYear: 2026,
        periodMonth: 12,
        fileName: "a.pdf",
        bytes: pdf,
      }),
    ).rejects.toSatisfy((e) => e instanceof AppError && /not supported yet/.test(e.message));
  });
});

describe("attendance worker", () => {
  it("CSV: deterministic analysis writes extraction, reconciliation and matched records", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee, schedule } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:02,19:04\n"),
    });
    const out = await processAttendanceJob(db, jobId, noAi);
    expect(out).toEqual({ status: "COMPLETED", error: null });
    const imported = await db.attendanceImport.findUniqueOrThrow({ where: { id: importId } });
    expect(imported.status).toBe("EXTRACTION_COMPLETED");
    const extraction = await db.attendanceExtraction.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });
    expect(extraction.extractionVersion).toBe(1);
    const reconciliation = await db.attendanceReconciliation.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });
    expect(reconciliation.scheduleId).toBe(schedule.id);
    expect(reconciliation.scheduleVersion).toBe(1);
    const record = await db.attendanceRecord.findFirstOrThrow({
      where: { reconciliationId: reconciliation.id },
    });
    expect(record.lateMinutes).toBe(0);
    expect(record.actualMinutes).toBe(12 * 60 + 2);
    expect(record.scheduleAssignmentId).not.toBeNull();
  });

  it("image: model-proposed punches are stored with the raw response and tagged as AI", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "scan.png",
      bytes: PNG,
    });
    const response = JSON.stringify({
      records: [
        {
          workDate: "2026-12-01",
          punches: [
            { time: "07:02", direction: "IN", sourcePage: 1, sourceRow: 2, confidence: 0.92 },
            { time: "19:04", direction: "OUT", sourcePage: 1, sourceRow: 2, confidence: 0.9 },
          ],
        },
      ],
      warnings: [],
    });
    const out = await processAttendanceJob(db, jobId, provider([response]));
    expect(out.status).toBe("COMPLETED");
    const extraction = await db.attendanceExtraction.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });
    expect(extraction.rawResponse).toMatchObject({ content: response });
    const reconciliation = await db.attendanceReconciliation.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });
    expect(reconciliation.status).toBe("UNDER_REVIEW"); // AI-sourced punches always go to review
    expect(
      await db.attendanceRecord.count({ where: { reconciliationId: reconciliation.id } }),
    ).toBeGreaterThan(0);
  });

  it("image: a failing provider marks the job and import failed and writes no reconciliation", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "scan.png",
      bytes: PNG,
    });
    const out = await processAttendanceJob(db, jobId, provider([new AiProviderError("bad key", false, 401)]));
    expect(out.status).toBe("FAILED");
    const job = await db.attendanceAIJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe("FAILED");
    expect(job.errorMessage).toBe("bad key");
    expect((await db.attendanceImport.findUniqueOrThrow({ where: { id: importId } })).status).toBe("FAILED");
    expect(await db.attendanceReconciliation.count({ where: { attendanceImportId: importId } })).toBe(0);
  });

  it("no published schedule: the import needs review and says why", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const dept = await createDepartment(db, adminCtx, {
      name: `Lonely ${uniqueSuffix()}`,
      code: `L${uniqueSuffix().slice(0, 4).toUpperCase()}`,
    });
    const employee = await createEmployee(db, adminCtx, {
      firstName: "No",
      lastName: "Schedule",
      dateOfBirth: "1990-05-01",
      phone: "+961 70 000000",
      email: `ns-${uniqueSuffix()}@example.test`,
      hireDate: "2020-01-01",
      employmentType: "FULL_TIME",
      primaryDepartmentId: dept.id,
    });
    void organizationId;
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:02,19:04\n"),
    });
    const out = await processAttendanceJob(db, jobId, noAi);
    expect(out.error).toMatch(/No published schedule/);
    expect((await db.attendanceImport.findUniqueOrThrow({ where: { id: importId } })).status).toBe(
      "REVIEW_REQUIRED",
    );
  });

  it("a draft schedule never counts as the published schedule", async () => {
    const { adminCtx, organizationId } = await setupOrg();
    const { employee, schedule } = await publishedEmployee(adminCtx, organizationId);
    await db.schedule.update({ where: { id: schedule.id }, data: { status: "DRAFT" } });
    const { jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:02,19:04\n"),
    });
    const out = await processAttendanceJob(db, jobId, noAi);
    expect(out.error).toMatch(/No published schedule/);
  });
});

describe("attendance approval and payroll", () => {
  it("submit, approve and payroll visibility follow the approval rules", async () => {
    const { organizationId, adminCtx, staffCtx } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:02,19:04\n"),
    });
    await processAttendanceJob(db, jobId, noAi);
    const rec = await db.attendanceReconciliation.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });

    // Payroll sees nothing before approval.
    expect(await getApprovedAttendanceForPayroll(db, adminCtx, employee.id, 2026, 12)).toEqual([]);

    // Staff cannot submit or approve.
    await expect(approveReconciliation(db, staffCtx, rec.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Approval before submission is refused.
    await expect(approveReconciliation(db, adminCtx, rec.id)).rejects.toMatchObject({ code: "CONFLICT" });

    await submitReconciliation(db, adminCtx, rec.id);
    expect((await db.attendanceReconciliation.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe(
      "PENDING_APPROVAL",
    );

    // Separation of duties: the submitter cannot approve.
    await expect(approveReconciliation(db, adminCtx, rec.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    // A second approver can approve.
    const approverUser = await createUser(db, {
      name: `Approver ${uniqueSuffix()}`,
      email: `approver-${uniqueSuffix()}@example.test`,
    });
    await addMember(db, organizationId, approverUser.id, "ORG_ADMIN");
    const approverCtx = await resolveTenantContext(
      db,
      await principal(db, approverUser.id),
      (await db.organization.findUniqueOrThrow({ where: { id: organizationId } })).slug,
    );
    await approveReconciliation(db, approverCtx, rec.id);

    const payroll = await getApprovedAttendanceForPayroll(db, adminCtx, employee.id, 2026, 12);
    expect(payroll).toHaveLength(1);
    expect(payroll[0]!.workDate).toBe("2026-12-01");
    expect(payroll[0]!.reconciliationId).toBe(rec.id);
    expect(payroll[0]!.actualMinutes).toBe(12 * 60 + 2);
  });

  it("return requires a reason and sends the reconciliation back to the clerk", async () => {
    const { organizationId, adminCtx } = await setupOrg();
    const { employee } = await publishedEmployee(adminCtx, organizationId);
    const { importId, jobId } = await uploadAttendanceDocument(db, adminCtx, {
      employeeId: employee.id,
      periodYear: 2026,
      periodMonth: 12,
      fileName: "dec.csv",
      bytes: CSV("2026-12-01,07:00,19:00\n"),
    });
    await processAttendanceJob(db, jobId, noAi);
    const rec = await db.attendanceReconciliation.findFirstOrThrow({
      where: { attendanceImportId: importId },
    });
    await submitReconciliation(db, adminCtx, rec.id);

    await expect(returnReconciliation(db, adminCtx, rec.id, { reason: "" })).rejects.toBeInstanceOf(AppError);
    await returnReconciliation(db, adminCtx, rec.id, { reason: "Clock-out is wrong" });
    const after = await db.attendanceReconciliation.findUniqueOrThrow({ where: { id: rec.id } });
    expect(after.status).toBe("RETURNED");
    expect(after.returnedReason).toBe("Clock-out is wrong");
    expect(await getApprovedAttendanceForPayroll(db, adminCtx, employee.id, 2026, 12)).toEqual([]);
  });
});
