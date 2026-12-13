import { describe, expect, it } from "vitest";

import { Prisma } from "@/generated/prisma/client";
import { calculateComponent, validateRule } from "@/lib/calculation/calculate";
import {
  evaluateFormula,
  FormulaError,
  MAX_FORMULA_LENGTH,
  parseFormula,
} from "@/lib/calculation/expression";

const d = (value: string) => new Prisma.Decimal(value);

describe("formula parser", () => {
  it("evaluates arithmetic with exact decimals", () => {
    const ast = parseFormula("0.1 + 0.2");
    expect(evaluateFormula(ast, {}).toString()).toBe("0.3");
  });

  it("respects precedence and parentheses", () => {
    expect(evaluateFormula(parseFormula("2 + 3 * 4"), {}).toString()).toBe("14");
    expect(evaluateFormula(parseFormula("(2 + 3) * 4"), {}).toString()).toBe("20");
    expect(evaluateFormula(parseFormula("-2 * -3"), {}).toString()).toBe("6");
  });

  it("uses min and max", () => {
    const inputs = { base_amount: d("1000") };
    expect(evaluateFormula(parseFormula("min(base_amount * 0.1, 50)"), inputs).toString()).toBe("50");
    expect(evaluateFormula(parseFormula("max(base_amount * 0.1, 50)"), inputs).toString()).toBe("100");
  });

  it("rejects unknown variables and functions with a position", () => {
    expect(() => parseFormula("salary * 2")).toThrow(FormulaError);
    expect(() => parseFormula("eval(1)")).toThrow(/not an allowed function/);
    expect(() => parseFormula("base_amount + ")).toThrow(FormulaError);
  });

  it("rejects code-like input without evaluating it", () => {
    expect(() => parseFormula("process.exit(1)")).toThrow(FormulaError);
    expect(() => parseFormula("1; 2")).toThrow(/not allowed/);
    expect(() => parseFormula("`x`")).toThrow(FormulaError);
  });

  it("rejects overly long formulas", () => {
    expect(() => parseFormula("1+".repeat(MAX_FORMULA_LENGTH))).toThrow(/at most/);
  });

  it("refuses division by zero instead of returning infinity", () => {
    expect(() =>
      evaluateFormula(parseFormula("base_amount / days"), { base_amount: d("10"), days: d("0") }),
    ).toThrow(/divides by zero/);
  });

  it("fails when a variable the formula reads was not provided", () => {
    expect(() => evaluateFormula(parseFormula("hours * 2"), {})).toThrow(/not provided/);
  });

  it("validateRule reports problems in formulas and conditions", () => {
    expect(validateRule("base_amount * 0.1", [])).toBeNull();
    expect(validateRule("base_amount * ", [])).toMatch(/ends too early/);
    expect(validateRule("base_amount", [{ variable: "hours", operator: ">", value: "abc" }])).toMatch(
      /not a number/,
    );
  });
});

describe("component calculation", () => {
  const inputs = {
    baseAmount: d("900"),
    hourlyRate: d("5"),
    dailyRate: d("45"),
    hours: d("10"),
    days: d("2"),
  };

  it("uses the component default when the assignment has no value of its own", () => {
    const result = calculateComponent(
      { id: "c", calculationMethod: "FIXED_AMOUNT", defaultValue: d("100") },
      { assignedValue: d("100") },
      inputs,
    );
    expect(result.amount.toString()).toBe("100");
  });

  it("an assignment override does not change the component default", () => {
    const component = { id: "c", calculationMethod: "FIXED_AMOUNT" as const, defaultValue: d("100") };
    const result = calculateComponent(component, { assignedValue: d("250") }, inputs);
    expect(result.amount.toString()).toBe("250");
    expect(component.defaultValue.toString()).toBe("100");
  });

  it("computes per-hour, per-day and percentage amounts", () => {
    expect(
      calculateComponent(
        { id: "c", calculationMethod: "PER_HOUR", defaultValue: d("3") },
        { assignedValue: d("3") },
        inputs,
      ).amount.toString(),
    ).toBe("30");
    expect(
      calculateComponent(
        { id: "c", calculationMethod: "PER_DAY", defaultValue: d("20") },
        { assignedValue: d("20") },
        inputs,
      ).amount.toString(),
    ).toBe("40");
    expect(
      calculateComponent(
        { id: "c", calculationMethod: "PERCENTAGE", defaultValue: d("10") },
        { assignedValue: d("10") },
        inputs,
      ).amount.toString(),
    ).toBe("90");
  });

  it("applies a method override when given", () => {
    const result = calculateComponent(
      { id: "c", calculationMethod: "FIXED_AMOUNT", defaultValue: d("100") },
      { assignedValue: d("10"), calculationMethodOverride: "PERCENTAGE" },
      inputs,
    );
    expect(result.method).toBe("PERCENTAGE");
    expect(result.amount.toString()).toBe("90");
  });

  it("picks the first matching formula rule by priority and rounds it", () => {
    const rules = [
      {
        id: "low",
        name: "Low",
        formula: "base_amount * 0.05",
        conditions: [],
        roundingMode: "HALF_UP" as const,
        roundingScale: 2,
        priority: 20,
      },
      {
        id: "high",
        name: "High",
        formula: "base_amount * 0.1",
        conditions: [{ variable: "base_amount" as const, operator: ">=" as const, value: "500" }],
        roundingMode: "DOWN" as const,
        roundingScale: 0,
        priority: 10,
      },
    ];
    const result = calculateComponent(
      { id: "c", calculationMethod: "FORMULA", defaultValue: d("0"), rules },
      { assignedValue: d("0") },
      { baseAmount: d("905") },
    );
    expect(result.ruleId).toBe("high");
    expect(result.amount.toString()).toBe("90");
  });

  it("fails clearly when no rule matches", () => {
    expect(() =>
      calculateComponent(
        { id: "c", calculationMethod: "FORMULA", defaultValue: d("0"), rules: [] },
        { assignedValue: d("0") },
        { baseAmount: d("100") },
      ),
    ).toThrow(/No formula rule/);
  });
});
