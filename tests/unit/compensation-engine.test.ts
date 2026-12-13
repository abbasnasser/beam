import { describe, expect, it } from "vitest";

import {
  FormulaError,
  applyRounding,
  compensationRuleDefinitionSchema,
  evaluateFirstApplicableRule,
  evaluateFormula,
  evaluateRuleDefinition,
  parseFormula,
  roundHalfUp,
  validateFormula,
} from "@/modules/compensation/engine";

describe("formula evaluation", () => {
  it("respects precedence, parentheses and unary operators", () => {
    expect(evaluateFormula("2 + 3 * 4", {})).toBe(14);
    expect(evaluateFormula("(2 + 3) * 4", {})).toBe(20);
    expect(evaluateFormula("-2 ^ 2", {})).toBe(-4);
    expect(evaluateFormula("2 ^ 3 ^ 2", {})).toBe(512);
    expect(evaluateFormula("10 % 4", {})).toBe(2);
  });

  it("reads only supplied variables", () => {
    expect(
      evaluateFormula("overtime_hours * hourly_rate * 1.5", { overtime_hours: 10, hourly_rate: 8 }),
    ).toBe(120);
    expect(evaluateFormula("employee.base / 30", { "employee.base": 900 })).toBe(30);
    expect(() => evaluateFormula("missing + 1", {})).toThrow(FormulaError);
  });

  it("supports comparisons, logic, conditionals and allow-listed functions", () => {
    expect(evaluateFormula("hours > 160 ? (hours - 160) * 2 : 0", { hours: 170 })).toBe(20);
    expect(evaluateFormula("if(hours > 160 and days >= 20, 100, 0)", { hours: 170, days: 21 })).toBe(100);
    expect(evaluateFormula("not (a == 1) || b != 2", { a: 1, b: 2 })).toBe(0);
    expect(
      evaluateFormula("min(a, b, 3) + max(1, 2) + clamp(15, 0, 10) + round(2.345, 2)", { a: 5, b: 4 }),
    ).toBeCloseTo(3 + 2 + 10 + 2.35);
  });

  it("evaluates if() lazily so the untaken branch cannot fail", () => {
    expect(evaluateFormula("if(days > 0, total / days, 0)", { days: 0, total: 100 })).toBe(0);
    expect(() => evaluateFormula("total / days", { days: 0, total: 100 })).toThrow(/Division by zero/);
  });
});

describe("formula safety", () => {
  const attacks = [
    "constructor",
    "__proto__",
    "toString()",
    "process.exit()",
    "require('fs')",
    "globalThis",
    "this",
    "a = 1",
    "a; b",
    "`x`",
    "[1]",
    "{}",
    "eval(1)",
    "Function(1)",
    "x => 1",
  ];

  it.each(attacks)("never reaches JavaScript for %s", (source) => {
    expect(() => evaluateFormula(source, {})).toThrow(FormulaError);
  });

  it("does not resolve prototype members as variables", () => {
    expect(() => evaluateFormula("hasOwnProperty", { a: 1 })).toThrow(/has no value/);
  });

  it("rejects unknown functions, wrong arity and runaway input", () => {
    expect(() => parseFormula("sqrt(4)")).toThrow(/Unknown function/);
    expect(() => parseFormula("round()")).toThrow(/argument/);
    expect(() => parseFormula("(".repeat(100) + "1" + ")".repeat(100))).toThrow(/nested/);
    expect(() => parseFormula("1+".repeat(1500) + "1")).toThrow(FormulaError);
    expect(() => parseFormula("")).toThrow(/empty/);
  });

  it("rejects non-finite results and variable values", () => {
    expect(() => evaluateFormula("10 ^ 400", {})).toThrow(/finite/);
    expect(() => evaluateFormula("x", { x: Number.NaN })).toThrow(/finite/);
  });

  it("validates variables against an allow-list", () => {
    expect(validateFormula("hours * rate", ["hours", "rate"])).toEqual({
      valid: true,
      variables: ["hours", "rate"],
      errors: [],
    });
    const bad = validateFormula("hours * other_employee_salary", ["hours"]);
    expect(bad.valid).toBe(false);
    expect(bad.errors[0]).toMatch(/other_employee_salary/);
    expect(validateFormula("hours *", ["hours"]).valid).toBe(false);
  });
});

describe("rounding", () => {
  it("handles floating-point edge cases", () => {
    expect(roundHalfUp(1.005, 2)).toBe(1.01);
    expect(roundHalfUp(-1.005, 2)).toBe(-1.01);
    expect(applyRounding(2.5, { mode: "HALF_EVEN", precision: 0 })).toBe(2);
    expect(applyRounding(3.5, { mode: "HALF_EVEN", precision: 0 })).toBe(4);
    expect(applyRounding(1.001, { mode: "UP", precision: 2 })).toBe(1.01);
    expect(applyRounding(1.019, { mode: "DOWN", precision: 2 })).toBe(1.01);
    expect(applyRounding(1.23456, { mode: "NONE", precision: 2 })).toBe(1.23456);
  });
});

describe("structured rules", () => {
  const overtime = compensationRuleDefinitionSchema.parse({
    inputs: [{ name: "overtime_hours" }, { name: "hourly_rate" }],
    conditions: { match: "all", conditions: [{ variable: "overtime_hours", operator: "gt", value: 0 }] },
    calculation: {
      method: "MULTIPLIER",
      quantityVariable: "overtime_hours",
      rateVariable: "hourly_rate",
      multiplier: 1.5,
    },
  });

  it("calculates the documented examples", () => {
    const transport = compensationRuleDefinitionSchema.parse({
      calculation: { method: "FIXED_AMOUNT", amount: 50 },
    });
    expect(evaluateRuleDefinition(transport, {})).toMatchObject({ applied: true, amount: 50 });

    const night = compensationRuleDefinitionSchema.parse({
      inputs: [{ name: "night_hours" }],
      calculation: { method: "PER_HOUR", hoursVariable: "night_hours", rate: 2.25 },
    });
    expect(evaluateRuleDefinition(night, { night_hours: 13 })).toMatchObject({ amount: 29.25 });

    expect(evaluateRuleDefinition(overtime, { overtime_hours: 7, hourly_rate: 5.555 })).toMatchObject({
      applied: true,
      amount: 58.33,
    });

    const housing = compensationRuleDefinitionSchema.parse({
      inputs: [{ name: "base_salary" }],
      calculation: { method: "PERCENTAGE", baseVariable: "base_salary", percentage: 12.5 },
    });
    expect(evaluateRuleDefinition(housing, { base_salary: 1000 })).toMatchObject({ amount: 125 });

    const custom = compensationRuleDefinitionSchema.parse({
      inputs: [{ name: "days_worked" }, { name: "bonus", required: false, defaultValue: 10 }],
      calculation: { method: "FORMULA", formula: "days_worked * 3 + bonus" },
      rounding: { mode: "DOWN", precision: 0 },
    });
    expect(evaluateRuleDefinition(custom, { days_worked: 20.7 })).toMatchObject({ amount: 72 });
  });

  it("skips when conditions are not met and ignores undeclared inputs", () => {
    const result = evaluateRuleDefinition(overtime, {
      overtime_hours: 0,
      hourly_rate: 5,
      salary_of_ceo: 1e6,
    });
    expect(result).toEqual({
      applied: false,
      reason: "CONDITIONS_NOT_MET",
      inputs: { overtime_hours: 0, hourly_rate: 5 },
    });
  });

  it("rejects missing required inputs", () => {
    expect(() => evaluateRuleDefinition(overtime, { overtime_hours: 3 })).toThrow(/hourly_rate/);
  });

  it("rejects definitions that reference undeclared variables", () => {
    const formula = compensationRuleDefinitionSchema.safeParse({
      inputs: [{ name: "hours" }],
      calculation: { method: "FORMULA", formula: "hours * secret" },
    });
    expect(formula.success).toBe(false);
    const perHour = compensationRuleDefinitionSchema.safeParse({
      calculation: { method: "PER_HOUR", hoursVariable: "hours", rate: 1 },
    });
    expect(perHour.success).toBe(false);
    const noRate = compensationRuleDefinitionSchema.safeParse({
      inputs: [{ name: "days" }],
      calculation: { method: "PER_DAY", daysVariable: "days" },
    });
    expect(noRate.success).toBe(false);
  });

  it("picks the first applicable rule by priority and effective dates", () => {
    const flat = (amount: number) =>
      compensationRuleDefinitionSchema.parse({ calculation: { method: "FIXED_AMOUNT", amount } });
    const rules = [
      {
        id: "b",
        priority: 10,
        active: true,
        effectiveFrom: new Date("2026-01-01"),
        effectiveUntil: null,
        definition: flat(10),
      },
      {
        id: "a",
        priority: 1,
        active: true,
        effectiveFrom: new Date("2026-03-01"),
        effectiveUntil: null,
        definition: flat(20),
      },
      {
        id: "c",
        priority: 0,
        active: false,
        effectiveFrom: new Date("2026-01-01"),
        effectiveUntil: null,
        definition: flat(99),
      },
    ];
    expect(evaluateFirstApplicableRule(rules, {}, new Date("2026-02-01"))).toMatchObject({
      ruleId: "b",
      amount: 10,
    });
    expect(evaluateFirstApplicableRule(rules, {}, new Date("2026-04-01"))).toMatchObject({
      ruleId: "a",
      amount: 20,
    });
    expect(evaluateFirstApplicableRule([], {}, new Date())).toBeNull();
  });
});
