import { createHash } from "node:crypto";

import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import type { RuleCondition } from "@/lib/calculation/calculate";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { idSchema, parseOrThrow } from "@/lib/validation";
import { listApprovedAttendanceForPeriod } from "@/modules/attendance/approval";
import { daysInMonth, ymd } from "@/modules/scheduling/time";

import {
  calculateEmployeePay,
  totalsOf,
  type EmployeePay,
  type PayIssue,
  type PayrollPolicy,
} from "./calculate";
import { csvRows, csvText } from "./csv";
import { adjustmentSchema, createRunSchema, payrollSettingsSchema, reasonSchema } from "./schemas";

type TenantTx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

/**
 * Payroll runs: DRAFT/RETURNED -> PENDING_APPROVAL -> APPROVED (final).
 * - Calculation reads salaries, components, leave and APPROVED attendance, and stores a snapshot.
 * - Manual adjustments and exclusions belong to the preparer and survive recalculation.
 * - Submit and approve recalculate in memory and refuse a run whose inputs changed since.
 * - Amounts never go into audit metadata.
 */

const EDITABLE = ["DRAFT", "RETURNED"] as const;
/** A run touches every employee, so it needs longer than Prisma's 5 second default. */
const LONG_TRANSACTION = { maxWait: 10_000, timeout: 60_000 };

const toDay = (date: Date): string => date.toISOString().slice(0, 10);
const toDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const isEditable = (status: string) => (EDITABLE as readonly string[]).includes(status);
const periodLabel = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;

function assertId(id: string, what: string): void {
  if (!idSchema.safeParse(id).success) throw new AppError("NOT_FOUND", `${what} not found.`);
}

const audit = (
  scoped: TenantTx,
  ctx: TenantContext,
  meta: RequestMeta | undefined,
  action: string,
  runId: string,
  metadata: Prisma.InputJsonObject = {},
) =>
  recordAudit(scoped, {
    action,
    entityType: "payroll_run",
    entityId: runId,
    organizationId: ctx.organizationId,
    actorUserId: ctx.userId,
    metadata,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
  });

/** Loads a run and locks its row, so two people cannot change or approve it at the same time. */
async function lockRun(scoped: TenantTx, ctx: TenantContext, runId: string) {
  assertId(runId, "Payroll run");
  await scoped.$queryRaw`
    SELECT "id" FROM "payroll_runs"
    WHERE "id" = ${runId}::uuid AND "organization_id" = ${ctx.organizationId}::uuid
    FOR UPDATE`;
  const run = await scoped.payrollRun.findFirst({ where: { id: runId } });
  if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
  return run;
}

async function lockEditableRun(scoped: TenantTx, ctx: TenantContext, runId: string) {
  const run = await lockRun(scoped, ctx, runId);
  if (!isEditable(run.status)) {
    throw new AppError("CONFLICT", "Only a draft or returned payroll run can be changed.");
  }
  return run;
}

// ---------------------------------------------------------------------------
// Pay rules
// ---------------------------------------------------------------------------

export async function getPayrollSettings(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW);
  return tenantDb(db, ctx).payrollSettings.findFirst();
}

export async function savePayrollSettings(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_MANAGE_SETTINGS);
  const input = parseOrThrow(payrollSettingsSchema, rawInput);
  const data = { ...input, overtimeMultiplier: new Prisma.Decimal(input.overtimeMultiplier) };
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const saved = await scoped.payrollSettings.upsert({
      where: { organizationId: ctx.organizationId },
      create: { ...data, organizationId: ctx.organizationId },
      update: data,
    });
    await recordAudit(scoped, {
      action: "payroll.settings_updated",
      entityType: "payroll_settings",
      entityId: saved.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: input,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return saved;
  });
}

async function loadPolicy(scoped: TenantTx): Promise<PayrollPolicy> {
  const rules = await scoped.payrollSettings.findFirst();
  const organization = await scoped.organizationSettings.findFirst({
    select: { standardMonthlyHours: true, standardDailyHours: true },
  });
  if (!rules) throw new AppError("CONFLICT", "Set your pay rules before running payroll.");
  if (!organization) throw new AppError("NOT_FOUND", "Organization settings not found.");
  return {
    overtimeMultiplier: rules.overtimeMultiplier,
    monthlyShortfallPolicy: rules.monthlyShortfallPolicy,
    approvedLeavePaid: rules.approvedLeavePaid,
    prorateFixedComponents: rules.prorateFixedComponents,
    ...organization,
  };
}

// ---------------------------------------------------------------------------
// Calculation
// ---------------------------------------------------------------------------

/**
 * Calculates every employee who worked for the organization in the month. `keep` adds
 * employees who already carry a manual adjustment or exclusion, so those are never dropped.
 */
async function calculateRun(
  scoped: TenantTx,
  policy: PayrollPolicy,
  year: number,
  month: number,
  keep: string[],
): Promise<{ results: EmployeePay[]; fingerprint: string }> {
  const start = toDate(ymd(year, month, 1));
  const end = toDate(ymd(year, month, daysInMonth(year, month)));

  const employees = await scoped.employee.findMany({
    where: {
      OR: [
        { id: { in: keep } },
        {
          hireDate: { lte: end },
          AND: [
            { OR: [{ terminationDate: null }, { terminationDate: { gte: start } }] },
            { OR: [{ archivedAt: null }, { archivedAt: { gte: start } }] },
          ],
        },
      ],
    },
    select: { id: true, hireDate: true, terminationDate: true, archivedAt: true, employmentStatus: true },
    orderBy: { id: "asc" },
  });
  const inMonth = {
    effectiveFrom: { lte: end },
    OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: start } }],
  };
  const salaries = await scoped.compensationProfile.findMany({
    where: { status: "ACTIVE", ...inMonth },
    orderBy: { effectiveFrom: "asc" },
  });
  const assignments = await scoped.employeeCompensationAssignment.findMany({
    where: { status: "ACTIVE", ...inMonth },
    include: { component: { include: { rules: { where: { status: "ACTIVE" } } } } },
    orderBy: [{ effectiveFrom: "asc" }, { id: "asc" }],
  });
  const leave = await scoped.leaveRequest.findMany({
    where: { status: "APPROVED", startDate: { lte: end }, endDate: { gte: start } },
    select: { employeeId: true, startDate: true, endDate: true },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
  });
  const attendance = await listApprovedAttendanceForPeriod(scoped, year, month);
  const published = await scoped.shiftAssignment.findMany({
    where: { schedule: { status: "PUBLISHED", year, month } },
    select: { id: true, employeeId: true, workDate: true },
  });
  const openImports = await scoped.attendanceImport.findMany({
    where: {
      periodYear: year,
      periodMonth: month,
      cancelledAt: null,
      status: { notIn: ["FAILED", "CANCELLED"] },
    },
    select: { employeeId: true },
  });

  const salariesOf = Map.groupBy(salaries, (row) => row.employeeId);
  const assignmentsOf = Map.groupBy(assignments, (row) => row.employeeId);
  const leaveOf = Map.groupBy(leave, (row) => row.employeeId);
  const attendanceOf = Map.groupBy(attendance, (row) => row.employeeId);
  const publishedOf = Map.groupBy(published, (row) => row.employeeId);
  const importing = new Set(openImports.map((row) => row.employeeId));

  const results = employees.map((employee): EmployeePay => {
    const lastDays = [employee.terminationDate, employee.archivedAt]
      .filter((date) => date !== null)
      .map(toDay)
      .sort();
    const employment = { from: toDay(employee.hireDate), until: lastDays[0] ?? null };
    const records = attendanceOf.get(employee.id) ?? [];
    const pay = calculateEmployeePay(
      {
        employeeId: employee.id,
        employment,
        suspended: employee.employmentStatus === "SUSPENDED",
        salaries: (salariesOf.get(employee.id) ?? []).map((row) => ({
          id: row.id,
          salaryType: row.salaryType,
          baseAmount: row.baseAmount,
          currency: row.currency,
          from: toDay(row.effectiveFrom),
          until: row.effectiveUntil ? toDay(row.effectiveUntil) : null,
        })),
        components: (assignmentsOf.get(employee.id) ?? []).map((row) => ({
          assignmentId: row.id,
          componentId: row.componentId,
          name: row.component.name,
          componentType: row.component.componentType,
          active: row.component.status === "ACTIVE",
          currency: row.component.currency,
          taxable: row.component.taxable,
          calculationMethod: row.component.calculationMethod,
          methodOverride: row.calculationMethodOverride,
          assignedValue: row.assignedValue,
          from: toDay(row.effectiveFrom),
          until: row.effectiveUntil ? toDay(row.effectiveUntil) : null,
          rules: row.component.rules.map((rule) => ({
            id: rule.id,
            name: rule.name,
            formula: rule.formula,
            conditions: rule.conditions as unknown as RuleCondition[],
            roundingMode: rule.roundingMode,
            roundingScale: rule.roundingScale,
            priority: rule.priority,
            from: toDay(rule.effectiveFrom),
            until: rule.effectiveUntil ? toDay(rule.effectiveUntil) : null,
          })),
        })),
        attendance: records.map((row) => ({
          workDate: toDay(row.workDate),
          scheduledPaidMinutes: row.scheduleAssignment?.paidMinutes ?? null,
          hasClockIn: row.clockIn !== null,
          hasClockOut: row.clockOut !== null,
          lateMinutes: row.lateMinutes,
          earlyDepartureMinutes: row.earlyDepartureMinutes,
          overtimeMinutes: row.overtimeCandidateMinutes,
        })),
        leave: (leaveOf.get(employee.id) ?? []).map((row) => ({
          from: toDay(row.startDate),
          until: toDay(row.endDate),
        })),
      },
      policy,
      year,
      month,
    );

    // Whether the attendance itself can be relied on.
    const shifts = (publishedOf.get(employee.id) ?? []).filter(
      (shift) => employment.until === null || toDay(shift.workDate) <= employment.until,
    );
    const attendanceIssues: PayIssue[] = [];
    if (records.length === 0 && (shifts.length > 0 || importing.has(employee.id))) {
      attendanceIssues.push({
        severity: "BLOCKING",
        code: "ATTENDANCE_NOT_APPROVED",
        message: "Attendance for this month is not approved yet.",
      });
    } else if (records.length > 0) {
      if (new Set(records.map((row) => row.reconciliationId)).size > 1) {
        attendanceIssues.push({
          severity: "BLOCKING",
          code: "DUPLICATE_ATTENDANCE",
          message: "More than one approved attendance review exists for this month.",
        });
      }
      const reviewed = new Set(records.map((row) => row.scheduleAssignmentId));
      if (shifts.some((shift) => !reviewed.has(shift.id))) {
        attendanceIssues.push({
          severity: "WARNING",
          code: "SCHEDULE_CHANGED",
          message: "The published schedule has shifts that the approved attendance does not cover.",
        });
      }
    }
    return { ...pay, issues: [...attendanceIssues, ...pay.issues] };
  });

  return { results, fingerprint: createHash("sha256").update(JSON.stringify(results)).digest("hex") };
}

/** Employees whose item carries something a person entered. */
async function employeesToKeep(scoped: TenantTx, runId: string): Promise<string[]> {
  const items = await scoped.payrollItem.findMany({
    where: { runId, OR: [{ excludedReason: { not: null } }, { adjustments: { some: {} } }] },
    select: { employeeId: true },
  });
  return items.map((item) => item.employeeId);
}

/** Replaces the calculated part of a run's items. Adjustments and exclusions are kept. */
async function storeResults(scoped: TenantTx, ctx: TenantContext, runId: string, results: EmployeePay[]) {
  const existing = await scoped.payrollItem.findMany({ where: { runId }, include: { adjustments: true } });
  const itemOf = new Map(existing.map((item) => [item.employeeId, item]));
  await scoped.payrollLine.deleteMany({ where: { item: { runId } } });

  const calculated = new Set(results.map((result) => result.employeeId));
  await scoped.payrollItem.deleteMany({
    where: { id: { in: existing.filter((i) => !calculated.has(i.employeeId)).map((i) => i.id) } },
  });

  const itemData = (result: EmployeePay) => ({
    currency: result.currency,
    ...totalsOf(result.lines, itemOf.get(result.employeeId)?.adjustments),
    workedMinutes: result.workedMinutes,
    overtimeMinutes: result.overtimeMinutes,
    issues: result.issues as unknown as Prisma.InputJsonArray,
  });
  const created = await scoped.payrollItem.createManyAndReturn({
    data: results
      .filter((result) => !itemOf.has(result.employeeId))
      .map((result) => ({
        organizationId: ctx.organizationId,
        runId,
        employeeId: result.employeeId,
        ...itemData(result),
      })),
    select: { id: true, employeeId: true },
  });
  for (const result of results) {
    const item = itemOf.get(result.employeeId);
    if (item) await scoped.payrollItem.update({ where: { id: item.id }, data: itemData(result) });
  }

  const idOf = new Map([...existing, ...created].map((item) => [item.employeeId, item.id]));
  await scoped.payrollLine.createMany({
    data: results.flatMap((result) =>
      result.lines.map((line, position) => ({
        ...line,
        organizationId: ctx.organizationId,
        itemId: idOf.get(result.employeeId)!,
        position,
      })),
    ),
  });
}

const snapshotOf = (policy: PayrollPolicy): Prisma.InputJsonObject => ({
  overtimeMultiplier: policy.overtimeMultiplier.toString(),
  monthlyShortfallPolicy: policy.monthlyShortfallPolicy,
  approvedLeavePaid: policy.approvedLeavePaid,
  prorateFixedComponents: policy.prorateFixedComponents,
  standardMonthlyHours: policy.standardMonthlyHours.toString(),
  standardDailyHours: policy.standardDailyHours.toString(),
});

export async function createPayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const { year, month } = parseOrThrow(createRunSchema, rawInput);
  if (toDate(ymd(year, month, 1)).getTime() > Date.now()) {
    throw new AppError("VALIDATION_ERROR", "Payroll cannot be run for a month that has not started.");
  }
  try {
    return await tenantDb(db, ctx).$transaction(async (scoped) => {
      const taken = await scoped.payrollRun.findFirst({
        where: { periodYear: year, periodMonth: month },
        select: { id: true },
      });
      if (taken) {
        throw new AppError("CONFLICT", `A payroll run for ${periodLabel(year, month)} already exists.`);
      }
      const policy = await loadPolicy(scoped);
      const { results, fingerprint } = await calculateRun(scoped, policy, year, month, []);
      const run = await scoped.payrollRun.create({
        data: {
          organizationId: ctx.organizationId,
          periodYear: year,
          periodMonth: month,
          settingsSnapshot: snapshotOf(policy),
          fingerprint,
          calculatedAt: new Date(),
          createdById: ctx.userId,
        },
      });
      await storeResults(scoped, ctx, run.id, results);
      await audit(scoped, ctx, meta, "payroll.run_created", run.id, {
        period: periodLabel(year, month),
        employees: results.length,
      });
      return run;
    }, LONG_TRANSACTION);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError("CONFLICT", `A payroll run for ${periodLabel(year, month)} already exists.`);
    }
    throw error;
  }
}

export async function recalculatePayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const run = await lockEditableRun(scoped, ctx, runId);
    const policy = await loadPolicy(scoped);
    const keep = await employeesToKeep(scoped, runId);
    const { results, fingerprint } = await calculateRun(
      scoped,
      policy,
      run.periodYear,
      run.periodMonth,
      keep,
    );
    await storeResults(scoped, ctx, runId, results);
    const updated = await scoped.payrollRun.update({
      where: { id: runId },
      data: { settingsSnapshot: snapshotOf(policy), fingerprint, calculatedAt: new Date() },
    });
    await audit(scoped, ctx, meta, "payroll.run_recalculated", runId, {
      employees: results.length,
      changed: fingerprint !== run.fingerprint,
    });
    return updated;
  }, LONG_TRANSACTION);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface CurrencyTotals {
  currency: string;
  employees: number;
  grossPay: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netPay: Prisma.Decimal;
}

type ItemForTotals = {
  currency: string | null;
  excludedReason: string | null;
  grossPay: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netPay: Prisma.Decimal;
};

/** Totals per currency. Currencies are never added together, and excluded employees are left out. */
function totalsByCurrency(items: ItemForTotals[]): CurrencyTotals[] {
  const totals = new Map<string, CurrencyTotals>();
  for (const item of items) {
    if (!item.currency || item.excludedReason !== null) continue;
    const zero = new Prisma.Decimal(0);
    const row = totals.get(item.currency) ?? {
      currency: item.currency,
      employees: 0,
      grossPay: zero,
      totalDeductions: zero,
      netPay: zero,
    };
    totals.set(item.currency, {
      currency: item.currency,
      employees: row.employees + 1,
      grossPay: row.grossPay.plus(item.grossPay),
      totalDeductions: row.totalDeductions.plus(item.totalDeductions),
      netPay: row.netPay.plus(item.netPay),
    });
  }
  return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

/** What stops this item from being paid as it stands. An excluded employee blocks nothing. */
export function blockingIssues(item: {
  excludedReason: string | null;
  netPay: Prisma.Decimal;
  issues: Prisma.JsonValue;
}): PayIssue[] {
  if (item.excludedReason !== null) return [];
  const blocking = (item.issues as unknown as PayIssue[]).filter((issue) => issue.severity === "BLOCKING");
  if (item.netPay.lessThan(0)) {
    blocking.push({
      severity: "BLOCKING",
      code: "NEGATIVE_NET",
      message: "Deductions are larger than gross pay.",
    });
  }
  return blocking;
}

const EMPLOYEE_NAME = { select: { firstName: true, lastName: true, employeeNumber: true } } as const;

export async function listPayrollRuns(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW);
  const runs = await tenantDb(db, ctx).payrollRun.findMany({
    include: {
      items: {
        select: {
          currency: true,
          excludedReason: true,
          grossPay: true,
          totalDeductions: true,
          netPay: true,
        },
      },
    },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    take: 60,
  });
  return runs.map(({ items, ...run }) => ({ ...run, totals: totalsByCurrency(items) }));
}

export async function getPayrollRun(db: PrismaClient, ctx: TenantContext, runId: string) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW);
  assertId(runId, "Payroll run");
  const run = await tenantDb(db, ctx).payrollRun.findFirst({
    where: { id: runId },
    include: {
      items: {
        include: { employee: EMPLOYEE_NAME },
        orderBy: [{ employee: { lastName: "asc" } }, { employee: { firstName: "asc" } }, { id: "asc" }],
      },
      approvals: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
  return { ...run, totals: totalsByCurrency(run.items) };
}

/** One employee in a run, with every line and adjustment behind the total. */
export async function getPayrollItem(db: PrismaClient, ctx: TenantContext, runId: string, itemId: string) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW);
  assertId(runId, "Payroll run");
  assertId(itemId, "Payroll entry");
  const item = await tenantDb(db, ctx).payrollItem.findFirst({
    where: { id: itemId, runId },
    include: {
      employee: EMPLOYEE_NAME,
      run: { select: { id: true, status: true, periodYear: true, periodMonth: true } },
      lines: { orderBy: { position: "asc" } },
      adjustments: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!item) throw new AppError("NOT_FOUND", "Payroll entry not found.");
  return item;
}

// ---------------------------------------------------------------------------
// Manual changes: adjustments and exclusions
// ---------------------------------------------------------------------------

async function loadItem(scoped: TenantTx, runId: string, itemId: string) {
  assertId(itemId, "Payroll entry");
  const item = await scoped.payrollItem.findFirst({ where: { id: itemId, runId } });
  if (!item) throw new AppError("NOT_FOUND", "Payroll entry not found.");
  return item;
}

async function refreshTotals(scoped: TenantTx, itemId: string) {
  const lines = await scoped.payrollLine.findMany({ where: { itemId } });
  const adjustments = await scoped.payrollAdjustment.findMany({ where: { itemId } });
  return scoped.payrollItem.update({ where: { id: itemId }, data: totalsOf(lines, adjustments) });
}

export async function addPayrollAdjustment(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  itemId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const input = parseOrThrow(adjustmentSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    await lockEditableRun(scoped, ctx, runId);
    const item = await loadItem(scoped, runId, itemId);
    if (!item.currency) {
      throw new AppError("CONFLICT", "Fix this employee's salary first, so the currency is known.");
    }
    const adjustment = await scoped.payrollAdjustment.create({
      data: {
        organizationId: ctx.organizationId,
        itemId,
        type: input.type,
        amount: new Prisma.Decimal(input.amount),
        reason: input.reason,
        createdById: ctx.userId,
      },
    });
    await refreshTotals(scoped, itemId);
    await audit(scoped, ctx, meta, "payroll.adjustment_added", runId, {
      employeeId: item.employeeId,
      adjustmentId: adjustment.id,
      type: input.type,
    });
    return adjustment;
  });
}

export async function removePayrollAdjustment(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  itemId: string,
  adjustmentId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  assertId(adjustmentId, "Adjustment");
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    await lockEditableRun(scoped, ctx, runId);
    const item = await loadItem(scoped, runId, itemId);
    const removed = await scoped.payrollAdjustment.deleteMany({ where: { id: adjustmentId, itemId } });
    if (removed.count === 0) throw new AppError("NOT_FOUND", "Adjustment not found.");
    const updated = await refreshTotals(scoped, itemId);
    await audit(scoped, ctx, meta, "payroll.adjustment_removed", runId, {
      employeeId: item.employeeId,
      adjustmentId,
    });
    return updated;
  });
}

/** Leaves one employee out of the run. They stay listed, with the reason. */
export async function excludeFromPayroll(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  itemId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const input = parseOrThrow(reasonSchema, rawInput);
  return setExclusion(db, ctx, runId, itemId, input.reason, meta);
}

export async function includeInPayroll(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  itemId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  return setExclusion(db, ctx, runId, itemId, null, meta);
}

async function setExclusion(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  itemId: string,
  excludedReason: string | null,
  meta?: RequestMeta,
) {
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    await lockEditableRun(scoped, ctx, runId);
    const item = await loadItem(scoped, runId, itemId);
    const updated = await scoped.payrollItem.update({ where: { id: itemId }, data: { excludedReason } });
    const action = excludedReason === null ? "payroll.employee_included" : "payroll.employee_excluded";
    await audit(scoped, ctx, meta, action, runId, { employeeId: item.employeeId });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Submit, approve, return
// ---------------------------------------------------------------------------

/** Recalculates in memory and compares, so nobody signs off on figures that are out of date. */
async function inputsChanged(
  scoped: TenantTx,
  run: { id: string; periodYear: number; periodMonth: number; fingerprint: string },
): Promise<boolean> {
  const policy = await loadPolicy(scoped);
  const keep = await employeesToKeep(scoped, run.id);
  const { fingerprint } = await calculateRun(scoped, policy, run.periodYear, run.periodMonth, keep);
  return fingerprint !== run.fingerprint;
}

export async function submitPayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const run = await lockEditableRun(scoped, ctx, runId);
    const items = await scoped.payrollItem.findMany({ where: { runId } });
    if (!items.some((item) => item.excludedReason === null)) {
      throw new AppError("CONFLICT", "There is nobody to pay in this run.");
    }
    const blocked = items.filter((item) => blockingIssues(item).length > 0).length;
    if (blocked > 0) {
      throw new AppError(
        "CONFLICT",
        `${blocked} ${blocked === 1 ? "employee has a problem" : "employees have problems"} to fix or exclude before submitting.`,
      );
    }
    if (await inputsChanged(scoped, run)) {
      throw new AppError(
        "CONFLICT",
        "Salaries, attendance or pay rules changed since the last calculation. Recalculate first.",
      );
    }
    const updated = await scoped.payrollRun.update({
      where: { id: runId },
      data: { status: "PENDING_APPROVAL", submittedById: ctx.userId, returnedReason: null },
    });
    await scoped.payrollApproval.create({
      data: {
        organizationId: ctx.organizationId,
        runId,
        action: "SUBMITTED",
        performedById: ctx.userId,
      },
    });
    await audit(scoped, ctx, meta, "payroll.submitted", runId);
    return updated;
  }, LONG_TRANSACTION);
}

export async function approvePayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_APPROVE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const run = await lockRun(scoped, ctx, runId);
    if (run.status !== "PENDING_APPROVAL") {
      throw new AppError("CONFLICT", "Only a submitted payroll run can be approved.");
    }
    if (run.submittedById === ctx.userId) {
      throw new AppError("FORBIDDEN", "Separation of duties: the person who submitted cannot approve.");
    }
    if (await inputsChanged(scoped, run)) {
      throw new AppError(
        "CONFLICT",
        "Salaries, attendance or pay rules changed since this run was submitted. Return it to be recalculated.",
      );
    }
    await scoped.payrollApproval.create({
      data: { organizationId: ctx.organizationId, runId, action: "APPROVED", performedById: ctx.userId },
    });
    const updated = await scoped.payrollRun.update({
      where: { id: runId },
      data: { status: "APPROVED", approvedById: ctx.userId, approvedAt: new Date() },
    });
    await audit(scoped, ctx, meta, "payroll.approved", runId);
    return updated;
  }, LONG_TRANSACTION);
}

export async function returnPayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_APPROVE);
  const input = parseOrThrow(reasonSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const run = await lockRun(scoped, ctx, runId);
    if (run.status !== "PENDING_APPROVAL") {
      throw new AppError("CONFLICT", "Only a submitted payroll run can be returned.");
    }
    const updated = await scoped.payrollRun.update({
      where: { id: runId },
      data: { status: "RETURNED", returnedReason: input.reason },
    });
    await scoped.payrollApproval.create({
      data: {
        organizationId: ctx.organizationId,
        runId,
        action: "RETURNED",
        performedById: ctx.userId,
        reason: input.reason,
      },
    });
    await audit(scoped, ctx, meta, "payroll.returned", runId);
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** The approved run as CSV, one row per paid employee. Drafts cannot be exported. */
export async function exportPayrollRun(
  db: PrismaClient,
  ctx: TenantContext,
  runId: string,
  meta?: RequestMeta,
): Promise<{ fileName: string; csv: string }> {
  assertTenantPermission(ctx, PERMISSIONS.PAYROLL_EXPORT);
  assertId(runId, "Payroll run");
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const run = await scoped.payrollRun.findFirst({ where: { id: runId } });
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found.");
    if (run.status !== "APPROVED") {
      throw new AppError("CONFLICT", "Only an approved payroll run can be exported.");
    }
    const items = await scoped.payrollItem.findMany({
      where: { runId, excludedReason: null },
      include: { employee: EMPLOYEE_NAME, lines: true, adjustments: true },
      orderBy: { employee: { employeeNumber: "asc" } },
    });
    const rows = items.map((item) => {
      const of = (...kinds: string[]) =>
        item.lines
          .filter((line) => kinds.includes(line.kind))
          .reduce((total, line) => total.plus(line.amount), new Prisma.Decimal(0));
      const adjustments = item.adjustments.reduce(
        (total, a) => (a.type === "EARNING" ? total.plus(a.amount) : total.minus(a.amount)),
        new Prisma.Decimal(0),
      );
      return [
        csvText(item.employee.employeeNumber),
        csvText(`${item.employee.firstName} ${item.employee.lastName}`),
        periodLabel(run.periodYear, run.periodMonth),
        item.currency ?? "",
        ...[
          of("BASE"),
          of("OVERTIME"),
          of("ABSENCE", "LATENESS", "UNPAID_LEAVE"),
          of("ALLOWANCE"),
          of("DEDUCTION"),
          adjustments,
          item.netPay,
        ].map((amount) => amount.toFixed(2)),
      ];
    });
    await audit(scoped, ctx, meta, "payroll.exported", runId, { employees: rows.length });
    const header = [
      "Employee number",
      "Name",
      "Period",
      "Currency",
      "Base pay",
      "Overtime",
      "Absence and unpaid leave",
      "Allowances",
      "Deductions",
      "Adjustments",
      "Net pay",
    ];
    return {
      fileName: `payroll-${periodLabel(run.periodYear, run.periodMonth)}.csv`,
      csv: csvRows([header, ...rows]),
    };
  }, LONG_TRANSACTION);
}
