/**
 * Payroll runs, service layer (real PostgreSQL). Attendance goes through the real
 * upload, analysis and approval path; schedules are published by setting the status.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
import type { AttendanceAIProvider } from "@/modules/attendance/ai-provider";
import { approveReconciliation, submitReconciliation } from "@/modules/attendance/approval";
import { processAttendanceJob, uploadAttendanceDocument } from "@/modules/attendance/service";
import {
  assignCompensationComponent,
  createCompensationComponent,
  recordSalary,
} from "@/modules/compensation/service";
import { createDepartment } from "@/modules/departments/service";
import {
  addPayrollAdjustment,
  approvePayrollRun,
  createPayrollRun,
  excludeFromPayroll,
  exportPayrollRun,
  getPayrollItem,
  getPayrollRun,
  includeInPayroll,
  listPayrollRuns,
  recalculatePayrollRun,
  removePayrollAdjustment,
  returnPayrollRun,
  savePayrollSettings,
  submitPayrollRun,
} from "@/modules/payroll/service";
import { addAssignment, createSchedule, createShiftTemplate } from "@/modules/scheduling/service";
import { createEmployee } from "@/modules/workforce/service";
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

const RULES = {
  overtimeMultiplier: "1.5",
  monthlyShortfallPolicy: "DEDUCT_ABSENCE",
  approvedLeavePaid: "yes",
  prorateFixedComponents: "yes",
};
const NOVEMBER = { year: 2026, month: 11 };
const noAi: AttendanceAIProvider = {
  name: "none",
  model: "none",
  complete: () => Promise.reject(new Error("not used")),
};

/** An organization with two admins (preparer and approver), one staff member and pay rules. */
async function setupOrg({ rules = true } = {}) {
  const superAdmin = await createSuperAdmin(db);
  const suffix = uniqueSuffix();
  const org = await provisionOrganization(
    await principal(db, superAdmin.id),
    {
      name: `Hotel ${suffix}`,
      admin: { name: "Preparer", email: `prep-${suffix}@example.test`, password: randomPassword() },
    },
    { db },
  );
  const contextFor = async (userId: string) =>
    resolveTenantContext(db, await principal(db, userId), org.slug);
  const approver = await createUser(db);
  await addMember(db, org.organizationId, approver.id, "ORG_ADMIN");
  const staff = await createUser(db);
  await addMember(db, org.organizationId, staff.id, "STAFF");
  const ctx = await contextFor(org.adminUserId);
  if (rules) await savePayrollSettings(db, ctx, RULES);
  const department = await createDepartment(db, ctx, { name: "Front desk", code: "FD" });
  return {
    ctx,
    approverCtx: await contextFor(approver.id),
    staffCtx: await contextFor(staff.id),
    departmentId: department.id,
  };
}

async function employee(
  ctx: TenantContext,
  departmentId: string,
  salary?: { salaryType: string; baseAmount: string },
) {
  const created = await createEmployee(db, ctx, {
    firstName: "Ana",
    lastName: `Lopez ${uniqueSuffix()}`,
    dateOfBirth: "1990-05-01",
    phone: "+961 70 000000",
    email: `ana-${uniqueSuffix()}@example.test`,
    hireDate: "2020-01-01",
    employmentType: "FULL_TIME",
    primaryDepartmentId: departmentId,
  });
  if (salary) {
    await recordSalary(db, ctx, created.id, { ...salary, currency: "USD", effectiveFrom: "2020-01-01" });
  }
  return created;
}

/** Publishes 08:00-17:00 shifts with a one hour unpaid break on 2 and 3 November. */
async function publishShifts(ctx: TenantContext, departmentId: string, employeeId: string) {
  const template = await createShiftTemplate(db, ctx, {
    name: "Day",
    code: `D${uniqueSuffix().slice(0, 4).toUpperCase()}`,
    startTime: "08:00",
    endTime: "17:00",
    breakMinutes: 60,
    shiftType: "DAY",
  });
  const schedule = await createSchedule(db, ctx, { departmentId, ...NOVEMBER });
  for (const workDate of ["2026-11-02", "2026-11-03"]) {
    await addAssignment(db, ctx, schedule.id, { employeeId, shiftTemplateId: template.id, workDate });
  }
  await db.schedule.update({
    where: { id: schedule.id },
    data: { status: "PUBLISHED", publishedAt: new Date() },
  });
}

async function approveAttendance(
  ctx: TenantContext,
  approverCtx: TenantContext,
  employeeId: string,
  rows: string,
) {
  const { importId, jobId } = await uploadAttendanceDocument(db, ctx, {
    employeeId,
    periodYear: NOVEMBER.year,
    periodMonth: NOVEMBER.month,
    fileName: "november.csv",
    bytes: Buffer.from(`Date,Clock In,Clock Out\n${rows}`, "utf8"),
  });
  await processAttendanceJob(db, jobId, noAi);
  const review = await db.attendanceReconciliation.findFirstOrThrow({
    where: { attendanceImportId: importId },
  });
  await db.attendanceDiscrepancy.updateMany({
    where: { attendanceRecord: { reconciliationId: review.id } },
    data: { resolutionStatus: "RESOLVED" },
  });
  await submitReconciliation(db, ctx, review.id);
  await approveReconciliation(db, approverCtx, review.id);
}

const issueCodes = (item: { issues: unknown }) =>
  (item.issues as { code: string }[]).map((issue) => issue.code);

describe("starting a run", () => {
  it("needs pay rules, a started month and permission, and allows one run per month", async () => {
    const { ctx, staffCtx, departmentId } = await setupOrg({ rules: false });
    await employee(ctx, departmentId, { salaryType: "MONTHLY", baseAmount: "3000" });
    await expect(createPayrollRun(db, ctx, NOVEMBER)).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("pay rules"),
    });
    await expect(savePayrollSettings(db, ctx, { overtimeMultiplier: "1.5" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    await savePayrollSettings(db, ctx, RULES);
    await expect(createPayrollRun(db, staffCtx, NOVEMBER)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createPayrollRun(db, ctx, { year: 2100, month: 1 })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });

    const attempts = await Promise.allSettled([
      createPayrollRun(db, ctx, NOVEMBER),
      createPayrollRun(db, ctx, NOVEMBER),
    ]);
    expect(attempts.map((a) => a.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(attempts.find((a) => a.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
    expect(await listPayrollRuns(db, ctx)).toHaveLength(1);
  });

  it("keeps organizations and staff out of each other's payroll", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    await employee(first.ctx, first.departmentId, { salaryType: "MONTHLY", baseAmount: "3000" });
    const run = await createPayrollRun(db, first.ctx, NOVEMBER);
    await expect(getPayrollRun(db, second.ctx, run.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(submitPayrollRun(db, second.ctx, run.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getPayrollRun(db, first.staffCtx, run.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getPayrollRun(db, first.ctx, "not-an-id")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("calculation from real attendance", () => {
  it("waits for approval, then pays worked time, overtime and components", async () => {
    const { ctx, approverCtx, departmentId } = await setupOrg();
    const ana = await employee(ctx, departmentId, { salaryType: "HOURLY", baseAmount: "10" });
    const meal = await createCompensationComponent(db, ctx, {
      name: "Meal",
      code: "MEAL",
      componentType: "ALLOWANCE",
      calculationMethod: "PER_DAY",
      defaultValue: "5",
      currency: "USD",
    });
    await assignCompensationComponent(db, ctx, ana.id, {
      componentId: meal.id,
      assignedValue: "5",
      effectiveFrom: "2020-01-01",
    });
    await publishShifts(ctx, departmentId, ana.id);

    const run = await createPayrollRun(db, ctx, NOVEMBER);
    const [before] = (await getPayrollRun(db, ctx, run.id)).items;
    expect(issueCodes(before!)).toContain("ATTENDANCE_NOT_APPROVED");
    await expect(submitPayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "CONFLICT" });

    await approveAttendance(ctx, approverCtx, ana.id, "2026-11-02,08:00,17:00\n2026-11-03,08:00,19:00\n");
    await recalculatePayrollRun(db, ctx, run.id);
    const item = await getPayrollItem(db, ctx, run.id, before!.id);
    // Two shifts of 8 paid hours, 2 hours of overtime at 1.5, and two meals.
    expect(item.lines.map((line) => [line.kind, line.amount.toFixed(2)])).toEqual([
      ["BASE", "160.00"],
      ["OVERTIME", "30.00"],
      ["ALLOWANCE", "10.00"],
    ]);
    expect(item.netPay.toFixed(2)).toBe("200.00");
    expect(issueCodes(item)).toEqual([]);
  });

  it("deducts a missed shift from a monthly salary under the organization's rule", async () => {
    const { ctx, approverCtx, departmentId } = await setupOrg();
    const ana = await employee(ctx, departmentId, { salaryType: "MONTHLY", baseAmount: "3000" });
    await publishShifts(ctx, departmentId, ana.id);
    await approveAttendance(ctx, approverCtx, ana.id, "2026-11-02,08:00,17:00\n");
    const run = await createPayrollRun(db, ctx, NOVEMBER);
    const { totals } = await getPayrollRun(db, ctx, run.id);
    expect(totals.map((t) => [t.currency, t.netPay.toFixed(2)])).toEqual([["USD", "2850.00"]]);
  });
});

describe("review, approval and locking", () => {
  it("runs from draft to a locked, exportable run", async () => {
    const { ctx, approverCtx, departmentId } = await setupOrg();
    await employee(ctx, departmentId, { salaryType: "MONTHLY", baseAmount: "3000" });
    const unpaid = await employee(ctx, departmentId);
    const run = await createPayrollRun(db, ctx, NOVEMBER);

    // A missing salary blocks submission until the employee is excluded.
    await expect(submitPayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "CONFLICT" });
    let items = (await getPayrollRun(db, ctx, run.id)).items;
    const unpaidItem = items.find((item) => item.employeeId === unpaid.id)!;
    const paidItem = items.find((item) => item.employeeId !== unpaid.id)!;
    await expect(
      addPayrollAdjustment(db, ctx, run.id, unpaidItem.id, { type: "EARNING", amount: "5", reason: "Bonus" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await excludeFromPayroll(db, ctx, run.id, unpaidItem.id, { reason: "Unpaid intern" });
    await includeInPayroll(db, ctx, run.id, unpaidItem.id);
    await excludeFromPayroll(db, ctx, run.id, unpaidItem.id, { reason: "Unpaid intern" });

    // Adjustments change the total and survive a recalculation.
    const slip = await addPayrollAdjustment(db, ctx, run.id, paidItem.id, {
      type: "DEDUCTION",
      amount: "9000",
      reason: "Typing mistake",
    });
    await expect(submitPayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "CONFLICT" }); // negative net
    await removePayrollAdjustment(db, ctx, run.id, paidItem.id, slip.id);
    await addPayrollAdjustment(db, ctx, run.id, paidItem.id, {
      type: "EARNING",
      amount: "100.50",
      reason: "Referral bonus",
    });
    await recalculatePayrollRun(db, ctx, run.id);
    items = (await getPayrollRun(db, ctx, run.id)).items;
    expect(items.find((item) => item.id === paidItem.id)!.netPay.toFixed(2)).toBe("3100.50");
    expect(items.find((item) => item.id === unpaidItem.id)!.excludedReason).toBe("Unpaid intern");

    await expect(exportPayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await submitPayrollRun(db, ctx, run.id);
    await expect(recalculatePayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(approvePayrollRun(db, ctx, run.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(returnPayrollRun(db, approverCtx, run.id, { reason: "" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    await returnPayrollRun(db, approverCtx, run.id, { reason: "Check the bonus" });
    await submitPayrollRun(db, ctx, run.id);
    await approvePayrollRun(db, approverCtx, run.id);

    const { csv, fileName } = await exportPayrollRun(db, ctx, run.id);
    expect(fileName).toBe("payroll-2026-11.csv");
    const rows = csv.trimEnd().split("\r\n");
    expect(rows).toHaveLength(2); // header and the one paid employee
    expect(rows[1]).toMatch(/,2026-11,USD,3000\.00,0\.00,0\.00,0\.00,0\.00,100\.50,3100\.50$/);

    // Locked in the service, and in the database itself.
    await expect(
      addPayrollAdjustment(db, ctx, run.id, paidItem.id, { type: "EARNING", amount: "1", reason: "Late" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const locked = /approved payroll runs cannot be changed/;
    await expect(db.payrollRun.update({ where: { id: run.id }, data: { status: "DRAFT" } })).rejects.toThrow(
      locked,
    );
    await expect(db.payrollItem.update({ where: { id: paidItem.id }, data: { netPay: 1 } })).rejects.toThrow(
      locked,
    );
    await expect(db.payrollLine.deleteMany({ where: { itemId: paidItem.id } })).rejects.toThrow(locked);
    await expect(db.payrollAdjustment.deleteMany({ where: { itemId: paidItem.id } })).rejects.toThrow(locked);

    // The audit trail names the steps and never an amount.
    const log = await db.auditLog.findMany({ where: { entityId: run.id }, orderBy: { createdAt: "asc" } });
    expect(log.map((entry) => entry.action)).toEqual(
      expect.arrayContaining([
        "payroll.run_created",
        "payroll.returned",
        "payroll.approved",
        "payroll.exported",
      ]),
    );
    expect(JSON.stringify(log.map((entry) => entry.metadata))).not.toMatch(/3000|3100|100\.5|9000/);
  });

  it("refuses to submit or approve figures whose inputs changed", async () => {
    const { ctx, approverCtx, departmentId } = await setupOrg();
    const ana = await employee(ctx, departmentId, { salaryType: "MONTHLY", baseAmount: "3000" });
    const raise = (baseAmount: string, effectiveFrom: string) =>
      recordSalary(db, ctx, ana.id, { salaryType: "MONTHLY", baseAmount, currency: "USD", effectiveFrom });
    const run = await createPayrollRun(db, ctx, NOVEMBER);

    await raise("3300", "2026-11-01");
    await expect(submitPayrollRun(db, ctx, run.id)).rejects.toMatchObject({
      message: expect.stringContaining("Recalculate"),
    });
    await recalculatePayrollRun(db, ctx, run.id);
    await submitPayrollRun(db, ctx, run.id);

    await raise("3600", "2026-11-16");
    await expect(approvePayrollRun(db, approverCtx, run.id)).rejects.toMatchObject({
      message: expect.stringContaining("Return it"),
    });
    await returnPayrollRun(db, approverCtx, run.id, { reason: "Salary changed" });
    await recalculatePayrollRun(db, ctx, run.id);
    await submitPayrollRun(db, ctx, run.id);
    await approvePayrollRun(db, approverCtx, run.id);
    const { totals } = await getPayrollRun(db, ctx, run.id);
    expect(totals[0]!.netPay.toFixed(2)).toBe("3450.00"); // 15 days of 3,300 and 15 of 3,600

    // A salary changed after approval leaves the approved run as it was.
    await raise("9000", "2026-11-20");
    expect((await getPayrollRun(db, ctx, run.id)).totals[0]!.netPay.toFixed(2)).toBe("3450.00");
  });
});
