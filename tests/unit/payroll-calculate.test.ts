import { describe, expect, it } from "vitest";

import { Prisma } from "@/generated/prisma/client";
import {
  calculateEmployeePay,
  totalsOf,
  type AttendanceInput,
  type ComponentInput,
  type EmployeePayInput,
  type PayrollPolicy,
  type SalaryInput,
} from "@/modules/payroll/calculate";
import { csvRows, csvText } from "@/modules/payroll/csv";

// November 2026 has 30 days. 3,000 a month over 160 standard hours is 18.75 an hour.
const dec = (value: string | number) => new Prisma.Decimal(value);

const POLICY: PayrollPolicy = {
  overtimeMultiplier: dec("1.5"),
  monthlyShortfallPolicy: "PAY_FULL",
  approvedLeavePaid: true,
  prorateFixedComponents: true,
  standardMonthlyHours: dec(160),
  standardDailyHours: dec(8),
};
const salary = (over: Partial<SalaryInput> = {}): SalaryInput => ({
  id: "salary-1",
  salaryType: "MONTHLY",
  baseAmount: dec(3000),
  currency: "USD",
  from: "2020-01-01",
  until: null,
  ...over,
});
const component = (over: Partial<ComponentInput> = {}): ComponentInput => ({
  assignmentId: "assignment-1",
  componentId: "component-1",
  name: "Transport",
  componentType: "ALLOWANCE",
  active: true,
  currency: "USD",
  taxable: false,
  calculationMethod: "FIXED_AMOUNT",
  methodOverride: null,
  assignedValue: dec(90),
  from: "2020-01-01",
  until: null,
  rules: [],
  ...over,
});
/** A fully worked 8 hour shift unless overridden. */
const shift = (workDate: string, over: Partial<AttendanceInput> = {}): AttendanceInput => ({
  workDate,
  scheduledPaidMinutes: 480,
  hasClockIn: true,
  hasClockOut: true,
  lateMinutes: 0,
  earlyDepartureMinutes: 0,
  overtimeMinutes: 0,
  ...over,
});
const missed = (workDate: string) => shift(workDate, { hasClockIn: false, hasClockOut: false });

function pay(input: Partial<EmployeePayInput> = {}, policy: Partial<PayrollPolicy> = {}) {
  const result = calculateEmployeePay(
    {
      employeeId: "employee-1",
      employment: { from: "2020-01-01", until: null },
      suspended: false,
      salaries: [salary()],
      components: [],
      attendance: [],
      leave: [],
      ...input,
    },
    { ...POLICY, ...policy },
    2026,
    11,
  );
  return {
    ...result,
    amounts: result.lines.map((line) => [line.kind, line.amount.toFixed(2)]),
    codes: result.issues.map((issue) => `${issue.severity}:${issue.code}`),
    net: totalsOf(result.lines).netPay.toFixed(2),
  };
}

describe("base pay", () => {
  it("pays a full monthly salary for a full month", () => {
    const result = pay();
    expect(result.amounts).toEqual([["BASE", "3000.00"]]);
    expect(result.codes).toEqual([]);
  });

  it("prorates by calendar days for a hire or a leaver, counting the last day", () => {
    expect(pay({ employment: { from: "2026-11-16", until: null } }).net).toBe("1500.00");
    expect(pay({ employment: { from: "2020-01-01", until: "2026-11-10" } }).net).toBe("1000.00");
  });

  it("splits a month at a salary change without losing or doubling a day", () => {
    const result = pay({
      salaries: [
        salary({ until: "2026-11-10" }),
        salary({ id: "salary-2", baseAmount: dec(3600), from: "2026-11-11" }),
      ],
    });
    expect(result.amounts).toEqual([
      ["BASE", "1000.00"],
      ["BASE", "2400.00"],
    ]);
  });

  it("pays hourly staff for scheduled paid time less lateness and early departure", () => {
    const result = pay({
      salaries: [salary({ salaryType: "HOURLY", baseAmount: dec(10) })],
      attendance: [
        shift("2026-11-02"),
        shift("2026-11-03", { lateMinutes: 30, earlyDepartureMinutes: 30 }),
        missed("2026-11-04"),
      ],
    });
    expect(result.amounts).toEqual([["BASE", "150.00"]]);
    expect(result.workedMinutes).toBe(900);
  });

  it("pays daily staff per day worked, whatever the lateness", () => {
    const result = pay({
      salaries: [salary({ salaryType: "DAILY", baseAmount: dec(80) })],
      attendance: [shift("2026-11-02"), shift("2026-11-03", { lateMinutes: 60 })],
    });
    expect(result.net).toBe("160.00");
  });

  it("flags hourly staff with no worked time instead of silently paying zero", () => {
    const result = pay({ salaries: [salary({ salaryType: "HOURLY" })] });
    expect(result.net).toBe("0.00");
    expect(result.codes).toEqual(["WARNING:NO_WORKED_TIME"]);
  });
});

describe("overtime", () => {
  const attendance = [shift("2026-11-02", { overtimeMinutes: 120 })];

  it("uses the hourly rate implied by the salary and the organization's multiplier", () => {
    expect(pay({ attendance }).amounts).toEqual([
      ["BASE", "3000.00"],
      ["OVERTIME", "56.25"],
    ]);
  });

  it("is reported, not paid, when the multiplier is zero", () => {
    const result = pay({ attendance }, { overtimeMultiplier: dec(0) });
    expect(result.net).toBe("3000.00");
    expect(result.codes).toEqual(["WARNING:OVERTIME_UNPAID"]);
  });

  it("is reported, not paid, on a custom salary", () => {
    const result = pay({ attendance, salaries: [salary({ salaryType: "CUSTOM" })] });
    expect(result.net).toBe("3000.00");
    expect(result.codes).toEqual(["WARNING:CUSTOM_OVERTIME"]);
  });
});

describe("absence, lateness and leave on a monthly salary", () => {
  const attendance = [missed("2026-11-02"), shift("2026-11-03", { lateMinutes: 60 })];

  it("follows the organization's shortfall rule", () => {
    expect(pay({ attendance }).net).toBe("3000.00");
    expect(pay({ attendance }, { monthlyShortfallPolicy: "DEDUCT_ABSENCE" }).net).toBe("2850.00");
    expect(pay({ attendance }, { monthlyShortfallPolicy: "DEDUCT_ABSENCE_AND_LATENESS" }).net).toBe(
      "2831.25",
    );
  });

  it("does not treat a shift covered by approved leave as absence", () => {
    const leave = [{ from: "2026-11-02", until: "2026-11-02" }];
    expect(pay({ attendance, leave }, { monthlyShortfallPolicy: "DEDUCT_ABSENCE" }).net).toBe("3000.00");
  });

  it("deducts unpaid leave per calendar day, once per day even when requests overlap", () => {
    const leave = [
      { from: "2026-10-28", until: "2026-11-02" },
      { from: "2026-11-02", until: "2026-11-03" },
    ];
    expect(pay({ leave }).net).toBe("3000.00");
    expect(pay({ leave }, { approvedLeavePaid: false }).amounts).toEqual([
      ["BASE", "3000.00"],
      ["UNPAID_LEAVE", "-300.00"],
    ]);
  });

  it("never deducts more than the base pay", () => {
    const month = Array.from({ length: 30 }, (_, i) => missed(`2026-11-${String(i + 1).padStart(2, "0")}`));
    expect(pay({ attendance: month }, { monthlyShortfallPolicy: "DEDUCT_ABSENCE" }).net).toBe("0.00");
  });

  it("tells the reviewer about leave of hourly staff", () => {
    const result = pay({
      salaries: [salary({ salaryType: "HOURLY" })],
      attendance: [shift("2026-11-03")],
      leave: [{ from: "2026-11-02", until: "2026-11-02" }],
    });
    expect(result.codes).toEqual(["WARNING:LEAVE_NOT_PAID"]);
  });
});

describe("attendance that cannot be read as worked time", () => {
  it("warns about a single punch and unscheduled attendance, and pays neither", () => {
    const result = pay({
      salaries: [salary({ salaryType: "HOURLY", baseAmount: dec(10) })],
      attendance: [
        shift("2026-11-02"),
        shift("2026-11-03", { hasClockOut: false }),
        shift("2026-11-07", { scheduledPaidMinutes: null, hasClockIn: false, hasClockOut: false }),
      ],
    });
    expect(result.net).toBe("80.00");
    expect(result.codes).toEqual(["WARNING:INCOMPLETE_PUNCH", "WARNING:UNSCHEDULED_ATTENDANCE"]);
  });

  it("does not pay attendance after the last day of employment", () => {
    const result = pay({
      salaries: [salary({ salaryType: "HOURLY", baseAmount: dec(10) })],
      employment: { from: "2020-01-01", until: "2026-11-10" },
      attendance: [shift("2026-11-10"), shift("2026-11-11")],
    });
    expect(result.net).toBe("80.00");
    expect(result.codes).toEqual(["WARNING:OUTSIDE_EMPLOYMENT"]);
  });
});

describe("components", () => {
  it("adds allowances to gross pay and takes deductions off net pay", () => {
    const result = pay({
      components: [
        component(),
        component({
          name: "Insurance",
          componentType: "DEDUCTION",
          calculationMethod: "PERCENTAGE",
          assignedValue: dec("2.5"),
        }),
      ],
    });
    const totals = totalsOf(result.lines);
    expect(totals.grossPay.toFixed(2)).toBe("3090.00");
    expect(totals.totalDeductions.toFixed(2)).toBe("75.00");
    expect(totals.netPay.toFixed(2)).toBe("3015.00");
  });

  it("prorates fixed amounts only when the organization says so", () => {
    const components = [component({ from: "2026-11-21" })];
    expect(pay({ components }).amounts).toContainEqual(["ALLOWANCE", "30.00"]);
    expect(pay({ components }, { prorateFixedComponents: false }).amounts).toContainEqual([
      "ALLOWANCE",
      "90.00",
    ]);
  });

  it("applies percentages to base pay earned while the component was assigned", () => {
    const components = [
      component({ calculationMethod: "PERCENTAGE", assignedValue: dec(10), from: "2026-11-16" }),
    ];
    expect(pay({ components }).amounts).toContainEqual(["ALLOWANCE", "150.00"]);
  });

  it("uses the formula rule in force at the end of the month", () => {
    const rule = {
      id: "old",
      name: "Old",
      formula: "hours * value",
      conditions: [],
      roundingMode: "HALF_UP" as const,
      roundingScale: 2,
      priority: 1,
      from: "2020-01-01",
      until: "2026-11-15",
    };
    const result = pay({
      attendance: [shift("2026-11-02", { overtimeMinutes: 60 })],
      components: [
        component({
          calculationMethod: "FORMULA",
          assignedValue: dec(2),
          rules: [
            rule,
            {
              ...rule,
              id: "new",
              formula: "(hours + overtime_hours) * value",
              from: "2026-11-16",
              until: null,
            },
          ],
        }),
      ],
    });
    expect(result.lines.at(-1)).toMatchObject({ source: { ruleId: "new" } });
    expect(result.amounts.at(-1)).toEqual(["ALLOWANCE", "18.00"]);
  });

  it("blocks on a formula that fails or a currency that differs, and skips inactive components", () => {
    const result = pay({
      components: [
        component({ name: "No rule", calculationMethod: "FORMULA" }),
        component({ name: "Euro", currency: "EUR" }),
        component({ name: "Retired", active: false }),
      ],
    });
    expect(result.amounts).toEqual([["BASE", "3000.00"]]);
    expect(result.codes).toEqual([
      "BLOCKING:COMPONENT_FAILED",
      "BLOCKING:COMPONENT_CURRENCY",
      "WARNING:COMPONENT_INACTIVE",
    ]);
  });
});

describe("inputs that stop a run", () => {
  it("blocks on days without a salary and names them", () => {
    const result = pay({ salaries: [salary({ from: "2026-11-04" })] });
    expect(result.codes).toEqual(["BLOCKING:NO_SALARY"]);
    expect(result.issues[0]!.message).toContain("2026-11-01 to 2026-11-03");
  });

  it("blocks when there is no salary, no employment or two currencies", () => {
    expect(pay({ salaries: [] })).toMatchObject({ currency: null, codes: ["BLOCKING:NO_SALARY"] });
    expect(pay({ employment: { from: "2026-12-01", until: null } }).codes).toEqual(["BLOCKING:NOT_EMPLOYED"]);
    const salaries = [
      salary({ until: "2026-11-10" }),
      salary({ id: "s2", currency: "EUR", from: "2026-11-11" }),
    ];
    expect(pay({ salaries })).toMatchObject({ currency: null, codes: ["BLOCKING:MIXED_CURRENCY"] });
  });
});

describe("totals and export cells", () => {
  it("includes adjustments in the direction they point", () => {
    const totals = totalsOf(pay().lines, [
      { type: "EARNING", amount: dec(100) },
      { type: "DEDUCTION", amount: dec("40.5") },
    ]);
    expect(totals.netPay.toFixed(2)).toBe("3059.50");
  });

  it("quotes cells and disarms spreadsheet formulas", () => {
    expect(csvText('Lopez, "Ana"')).toBe('"Lopez, ""Ana"""');
    expect(csvText("=1+1")).toBe("'=1+1");
    expect(csvRows([["a", "b"], ["c"]])).toBe("a,b\r\nc\r\n");
  });
});
