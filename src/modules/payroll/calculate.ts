import { Prisma } from "@/generated/prisma/client";
import {
  calculateComponent,
  roundAmount,
  type CalculationMethodValue,
  type CalculationRule,
} from "@/lib/calculation/calculate";
import { monthDays } from "@/modules/scheduling/time";

/**
 * One employee's pay for one month. Pure: no database, no clock, no randomness, so the
 * same inputs always give the same lines. Days are "YYYY-MM-DD" strings.
 *
 * Anything the inputs do not settle becomes an issue instead of a guess. BLOCKING issues
 * stop the run from being submitted; WARNING issues are for the reviewer to read.
 * The rules are described in docs/modules/PAYROLL.md.
 */

type Decimal = Prisma.Decimal;
const dec = (value: number) => new Prisma.Decimal(value);
const ZERO = dec(0);
const money = (value: Decimal) => roundAmount(value, "HALF_UP", 2);
const hoursOf = (minutes: number) => dec(minutes).dividedBy(60);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export interface PayrollPolicy {
  overtimeMultiplier: Decimal;
  monthlyShortfallPolicy: "PAY_FULL" | "DEDUCT_ABSENCE" | "DEDUCT_ABSENCE_AND_LATENESS";
  approvedLeavePaid: boolean;
  prorateFixedComponents: boolean;
  standardMonthlyHours: Decimal;
  standardDailyHours: Decimal;
}

interface Period {
  from: string;
  /** Inclusive last day; null while open. */
  until: string | null;
}

export interface SalaryInput extends Period {
  id: string;
  salaryType: "MONTHLY" | "HOURLY" | "DAILY" | "CUSTOM";
  baseAmount: Decimal;
  currency: string;
}

export interface ComponentInput extends Period {
  assignmentId: string;
  componentId: string;
  name: string;
  componentType: "ALLOWANCE" | "DEDUCTION";
  active: boolean;
  currency: string;
  taxable: boolean;
  calculationMethod: CalculationMethodValue;
  methodOverride: CalculationMethodValue | null;
  assignedValue: Decimal;
  rules: (CalculationRule & Period)[];
}

/** One approved attendance record. */
export interface AttendanceInput {
  workDate: string;
  /** Paid length of the scheduled shift; null when the record belongs to no shift. */
  scheduledPaidMinutes: number | null;
  hasClockIn: boolean;
  hasClockOut: boolean;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  overtimeMinutes: number;
}

export interface EmployeePayInput {
  employeeId: string;
  employment: Period;
  suspended: boolean;
  salaries: SalaryInput[];
  components: ComponentInput[];
  attendance: AttendanceInput[];
  /** Approved leave. */
  leave: { from: string; until: string }[];
}

export type IssueSeverity = "BLOCKING" | "WARNING";
export interface PayIssue {
  severity: IssueSeverity;
  code: string;
  message: string;
}

export type LineKind =
  "BASE" | "OVERTIME" | "ABSENCE" | "LATENESS" | "UNPAID_LEAVE" | "ALLOWANCE" | "DEDUCTION";

export interface PayLine {
  kind: LineKind;
  label: string;
  detail: string;
  /** Signed: positive adds to net pay, negative reduces it. */
  amount: Decimal;
  taxable: boolean | null;
  source: Record<string, string>;
}

export interface EmployeePay {
  employeeId: string;
  currency: string | null;
  lines: PayLine[];
  issues: PayIssue[];
  workedMinutes: number;
  overtimeMinutes: number;
}

const covers = (period: Period, day: string) =>
  period.from <= day && (period.until === null || day <= period.until);

/** "2026-11-03" or "2026-11-03 to 2026-11-05"; several runs are joined with commas. */
function describeDays(days: string[], calendar: string[]): string {
  const wanted = new Set(days);
  const ranges: string[][] = [];
  let open = false;
  for (const day of calendar) {
    if (!wanted.has(day)) {
      open = false;
    } else if (open) {
      ranges.at(-1)!.push(day);
    } else {
      ranges.push([day]);
      open = true;
    }
  }
  return ranges.map((r) => (r.length === 1 ? r[0] : `${r[0]} to ${r.at(-1)}`)).join(", ");
}

const duration = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

/** Hourly and daily rates implied by a salary, using the organization's standard hours. */
export function ratesFor(
  salary: Pick<SalaryInput, "salaryType" | "baseAmount">,
  policy: Pick<PayrollPolicy, "standardMonthlyHours" | "standardDailyHours">,
): { hourly: Decimal; daily: Decimal } {
  switch (salary.salaryType) {
    case "HOURLY":
      return { hourly: salary.baseAmount, daily: salary.baseAmount.times(policy.standardDailyHours) };
    case "DAILY":
      return { hourly: salary.baseAmount.dividedBy(policy.standardDailyHours), daily: salary.baseAmount };
    case "MONTHLY":
    case "CUSTOM": {
      const hourly = salary.baseAmount.dividedBy(policy.standardMonthlyHours);
      return { hourly, daily: hourly.times(policy.standardDailyHours) };
    }
  }
}

interface WorkedShift {
  workDate: string;
  regularMinutes: number;
  overtimeMinutes: number;
  shortMinutes: number;
}

export function calculateEmployeePay(
  input: EmployeePayInput,
  policy: PayrollPolicy,
  year: number,
  month: number,
): EmployeePay {
  const calendar = monthDays(year, month);
  const issues: PayIssue[] = [];
  const lines: PayLine[] = [];
  const block = (code: string, message: string) => issues.push({ severity: "BLOCKING", code, message });
  const warn = (code: string, message: string) => issues.push({ severity: "WARNING", code, message });
  const result = (currency: string | null, workedMinutes = 0, overtimeMinutes = 0): EmployeePay => ({
    employeeId: input.employeeId,
    currency,
    lines,
    issues,
    workedMinutes,
    overtimeMinutes,
  });

  const employedDays = calendar.filter((day) => covers(input.employment, day));
  if (employedDays.length === 0) {
    block("NOT_EMPLOYED", "Not employed in this month. Exclude them, or remove their adjustments.");
    return result(null);
  }
  if (input.suspended) {
    warn("SUSPENDED", "This employee is suspended. Suspension does not change pay by itself.");
  }

  const salaryOn = (day: string) => input.salaries.find((salary) => covers(salary, day));
  const withoutSalary = employedDays.filter((day) => !salaryOn(day));
  if (withoutSalary.length > 0) {
    block("NO_SALARY", `No salary is recorded for ${describeDays(withoutSalary, calendar)}.`);
  }
  const segments = input.salaries
    .map((salary) => ({ salary, days: employedDays.filter((day) => salaryOn(day) === salary) }))
    .filter((segment) => segment.days.length > 0)
    .sort((a, b) => a.days[0]!.localeCompare(b.days[0]!));
  if (segments.length === 0) return result(null);

  const currencies = new Set(segments.map((segment) => segment.salary.currency));
  if (currencies.size > 1) {
    block("MIXED_CURRENCY", `The salary changes currency during the month (${[...currencies].join(", ")}).`);
    return result(null);
  }
  const currency = segments[0]!.salary.currency;

  // --- Attendance -----------------------------------------------------------
  const employed = new Set(employedDays);
  const leaveDays = new Set(
    employedDays.filter((day) => input.leave.some((l) => l.from <= day && day <= l.until)),
  );
  const worked: WorkedShift[] = [];
  const absences: { workDate: string; minutes: number }[] = [];
  const incomplete: string[] = [];
  const unscheduled: string[] = [];
  const outside: string[] = [];
  for (const record of input.attendance) {
    if (!employed.has(record.workDate)) {
      outside.push(record.workDate);
    } else if (record.scheduledPaidMinutes === null) {
      unscheduled.push(record.workDate);
    } else if (record.hasClockIn && record.hasClockOut) {
      const shortMinutes = Math.min(
        record.scheduledPaidMinutes,
        record.lateMinutes + record.earlyDepartureMinutes,
      );
      worked.push({
        workDate: record.workDate,
        regularMinutes: record.scheduledPaidMinutes - shortMinutes,
        overtimeMinutes: record.overtimeMinutes,
        shortMinutes,
      });
    } else if (record.hasClockIn || record.hasClockOut) {
      incomplete.push(record.workDate);
    } else if (!leaveDays.has(record.workDate)) {
      absences.push({ workDate: record.workDate, minutes: record.scheduledPaidMinutes });
    }
  }
  if (incomplete.length > 0) {
    warn(
      "INCOMPLETE_PUNCH",
      `A clock-in or clock-out is missing on ${describeDays(incomplete, calendar)}. That time is not counted as worked or as absence.`,
    );
  }
  if (unscheduled.length > 0) {
    warn(
      "UNSCHEDULED_ATTENDANCE",
      `Attendance outside the schedule on ${describeDays(unscheduled, calendar)} is not paid automatically.`,
    );
  }
  if (outside.length > 0) {
    // These days may fall outside the month, so they are listed one by one.
    warn(
      "OUTSIDE_EMPLOYMENT",
      `Attendance on ${[...new Set(outside)].join(", ")} is outside their employment in this month and is not paid.`,
    );
  }

  const within = <T extends { workDate: string }>(items: T[], days: string[]) => {
    const set = new Set(days);
    return items.filter((item) => set.has(item.workDate));
  };
  const share = (days: string[]) => `${days.length} of ${calendar.length} calendar days`;

  /** Base pay earned by one salary over some of its days, before absence and overtime. */
  const basePay = (salary: SalaryInput, days: string[]): Decimal => {
    const shifts = within(worked, days);
    switch (salary.salaryType) {
      case "HOURLY":
        return salary.baseAmount.times(hoursOf(sum(shifts.map((s) => s.regularMinutes))));
      case "DAILY":
        return salary.baseAmount.times(new Set(shifts.map((s) => s.workDate)).size);
      case "MONTHLY":
      case "CUSTOM":
        return salary.baseAmount.times(days.length).dividedBy(calendar.length);
    }
  };

  // --- Base pay, overtime and shortfalls, per salary in force ----------------
  for (const { salary, days } of segments) {
    const rates = ratesFor(salary, policy);
    const source = { salaryId: salary.id };
    const shifts = within(worked, days);
    const base = money(basePay(salary, days));
    const regular = sum(shifts.map((s) => s.regularMinutes));
    const rate = `${salary.baseAmount.toFixed(2)} ${currency}`;
    lines.push({
      kind: "BASE",
      label: "Base pay",
      detail:
        salary.salaryType === "HOURLY"
          ? `${duration(regular)} at ${rate} per hour`
          : salary.salaryType === "DAILY"
            ? `${new Set(shifts.map((s) => s.workDate)).size} days worked at ${rate} per day`
            : `${rate} per month, ${share(days)}`,
      amount: base,
      taxable: null,
      source,
    });

    const attendancePaid = salary.salaryType === "HOURLY" || salary.salaryType === "DAILY";
    if (attendancePaid && shifts.length === 0) {
      warn("NO_WORKED_TIME", `No worked shifts between ${days[0]} and ${days.at(-1)}, so base pay is zero.`);
    }
    const leaveInSegment = days.filter((day) => leaveDays.has(day));
    if (attendancePaid && leaveInSegment.length > 0) {
      warn(
        "LEAVE_NOT_PAID",
        `Approved leave on ${describeDays(leaveInSegment, calendar)}. Hourly and daily staff are paid for worked time only; add an adjustment if this leave is paid.`,
      );
    }

    const overtime = sum(shifts.map((s) => s.overtimeMinutes));
    if (overtime > 0) {
      if (salary.salaryType === "CUSTOM") {
        warn(
          "CUSTOM_OVERTIME",
          `${duration(overtime)} of overtime is not paid automatically on a custom salary.`,
        );
      } else if (policy.overtimeMultiplier.isZero()) {
        warn("OVERTIME_UNPAID", `${duration(overtime)} of overtime is not paid under your pay rules.`);
      } else {
        lines.push({
          kind: "OVERTIME",
          label: "Overtime",
          detail: `${duration(overtime)} at ${rates.hourly.toFixed(4)} ${currency} per hour × ${policy.overtimeMultiplier.toString()}`,
          amount: money(rates.hourly.times(policy.overtimeMultiplier).times(hoursOf(overtime))),
          taxable: null,
          source,
        });
      }
    }

    if (salary.salaryType !== "MONTHLY") continue;

    // Together these can never take away more than the base pay they reduce.
    let remaining = base;
    const reduce = (kind: LineKind, label: string, detail: string, wanted: Decimal) => {
      const amount = Prisma.Decimal.min(money(wanted), remaining);
      remaining = remaining.minus(amount);
      const limited = amount.lessThan(money(wanted)) ? ", limited to the base pay" : "";
      lines.push({ kind, label, detail: detail + limited, amount: amount.negated(), taxable: null, source });
    };
    if (!policy.approvedLeavePaid && leaveInSegment.length > 0) {
      reduce(
        "UNPAID_LEAVE",
        "Unpaid leave",
        `${describeDays(leaveInSegment, calendar)}, ${share(leaveInSegment)}`,
        salary.baseAmount.times(leaveInSegment.length).dividedBy(calendar.length),
      );
    }
    const missed = within(absences, days);
    if (policy.monthlyShortfallPolicy !== "PAY_FULL" && missed.length > 0) {
      const minutes = sum(missed.map((a) => a.minutes));
      reduce(
        "ABSENCE",
        "Absence",
        `${missed.length} missed ${missed.length === 1 ? "shift" : "shifts"}, ${duration(minutes)} at ${rates.hourly.toFixed(4)} ${currency} per hour`,
        rates.hourly.times(hoursOf(minutes)),
      );
    }
    const short = sum(shifts.map((s) => s.shortMinutes));
    if (policy.monthlyShortfallPolicy === "DEDUCT_ABSENCE_AND_LATENESS" && short > 0) {
      reduce(
        "LATENESS",
        "Late arrival and early departure",
        `${duration(short)} at ${rates.hourly.toFixed(4)} ${currency} per hour`,
        rates.hourly.times(hoursOf(short)),
      );
    }
  }

  // --- Allowances and deductions ---------------------------------------------
  for (const component of input.components) {
    const days = employedDays.filter((day) => covers(component, day));
    if (days.length === 0) continue;
    if (!component.active) {
      warn("COMPONENT_INACTIVE", `${component.name} is assigned but inactive, so it is left out.`);
      continue;
    }
    if (component.currency !== currency) {
      block(
        "COMPONENT_CURRENCY",
        `${component.name} is in ${component.currency}, but the salary is in ${currency}.`,
      );
      continue;
    }
    const lastDay = days.at(-1)!;
    const salary = salaryOn(lastDay);
    if (!salary) continue; // NO_SALARY already blocks this employee.

    // Every input covers only the days the component was assigned.
    const rates = ratesFor(salary, policy);
    const shifts = within(worked, days);
    const window = new Set(days);
    const base = segments.reduce(
      (total, segment) =>
        total.plus(
          basePay(
            segment.salary,
            segment.days.filter((day) => window.has(day)),
          ),
        ),
      ZERO,
    );
    try {
      const calculated = calculateComponent(
        {
          id: component.componentId,
          calculationMethod: component.calculationMethod,
          defaultValue: component.assignedValue,
          rules: component.rules.filter((rule) => covers(rule, lastDay)),
        },
        { assignedValue: component.assignedValue, calculationMethodOverride: component.methodOverride },
        {
          baseAmount: money(base),
          hourlyRate: rates.hourly,
          dailyRate: rates.daily,
          hours: hoursOf(sum(shifts.map((s) => s.regularMinutes))),
          overtimeHours: hoursOf(sum(shifts.map((s) => s.overtimeMinutes))),
          days: dec(new Set(shifts.map((s) => s.workDate)).size),
        },
      );
      const prorated =
        calculated.method === "FIXED_AMOUNT" &&
        policy.prorateFixedComponents &&
        days.length < calendar.length;
      const amount = money(
        prorated ? calculated.amount.times(days.length).dividedBy(calendar.length) : calculated.amount,
      );
      if (amount.isNegative() && !amount.isZero()) {
        block("COMPONENT_FAILED", `${component.name} came out negative (${amount.toFixed(2)}).`);
        continue;
      }
      const value = component.assignedValue.toString();
      const details: Record<CalculationMethodValue, string> = {
        FIXED_AMOUNT: prorated ? `Fixed ${value}, ${share(days)}` : `Fixed ${value}`,
        PER_HOUR: `${value} per hour worked, ${duration(sum(shifts.map((s) => s.regularMinutes)))}`,
        PER_DAY: `${value} per day worked, ${new Set(shifts.map((s) => s.workDate)).size} days`,
        PERCENTAGE: `${value}% of base pay ${money(base).toFixed(2)}`,
        MULTIPLIER: `${value} × base pay ${money(base).toFixed(2)}`,
        FORMULA: `Rule "${calculated.ruleName}"`,
      };
      lines.push({
        kind: component.componentType,
        label: component.name,
        detail: details[calculated.method],
        amount: component.componentType === "DEDUCTION" ? amount.negated() : amount,
        taxable: component.taxable,
        source: {
          assignmentId: component.assignmentId,
          ...(calculated.ruleId ? { ruleId: calculated.ruleId } : {}),
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown error.";
      block("COMPONENT_FAILED", `${component.name} could not be calculated: ${reason}`);
    }
  }

  return result(
    currency,
    sum(worked.map((s) => s.regularMinutes)),
    sum(worked.map((s) => s.overtimeMinutes)),
  );
}

export interface PayTotals {
  grossPay: Decimal;
  totalDeductions: Decimal;
  netPay: Decimal;
}

/** Absence, lateness and unpaid leave lower gross pay; deductions come off afterwards. */
export function totalsOf(
  lines: { kind: LineKind; amount: Decimal }[],
  adjustments: { type: "EARNING" | "DEDUCTION"; amount: Decimal }[] = [],
): PayTotals {
  let grossPay = ZERO;
  let totalDeductions = ZERO;
  for (const line of lines) {
    if (line.kind === "DEDUCTION") totalDeductions = totalDeductions.minus(line.amount);
    else grossPay = grossPay.plus(line.amount);
  }
  for (const adjustment of adjustments) {
    if (adjustment.type === "DEDUCTION") totalDeductions = totalDeductions.plus(adjustment.amount);
    else grossPay = grossPay.plus(adjustment.amount);
  }
  return { grossPay, totalDeductions, netPay: grossPay.minus(totalDeductions) };
}
