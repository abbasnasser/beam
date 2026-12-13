import { Prisma } from "@/generated/prisma/client";

import { evaluateFormula, parseFormula, variablesOf, type FormulaVariable, type Node } from "./expression";

export type CalculationMethodValue =
  "FIXED_AMOUNT" | "PER_HOUR" | "PER_DAY" | "PERCENTAGE" | "MULTIPLIER" | "FORMULA";

export type RoundingModeValue = "HALF_UP" | "DOWN" | "UP";

export type ConditionOperator = ">" | ">=" | "<" | "<=" | "==";

export interface RuleCondition {
  variable: FormulaVariable;
  operator: ConditionOperator;
  value: string;
}

export interface CalculationRule {
  id: string;
  name: string;
  formula: string;
  conditions: RuleCondition[];
  roundingMode: RoundingModeValue;
  roundingScale: number;
  priority: number;
}

export interface CalculationInputs {
  /** Base salary for the period, as a decimal. */
  baseAmount: Prisma.Decimal;
  hourlyRate?: Prisma.Decimal;
  dailyRate?: Prisma.Decimal;
  hours?: Prisma.Decimal;
  overtimeHours?: Prisma.Decimal;
  days?: Prisma.Decimal;
}

export interface ComponentForCalculation {
  id: string;
  calculationMethod: CalculationMethodValue;
  /** The component default. An assignment's own value replaces it. */
  defaultValue: Prisma.Decimal;
  rules?: CalculationRule[];
}

export interface AssignmentForCalculation {
  assignedValue: Prisma.Decimal;
  calculationMethodOverride?: CalculationMethodValue | null;
}

export interface CalculationResult {
  amount: Prisma.Decimal;
  method: CalculationMethodValue;
  /** The rule that produced a FORMULA result, when there is one. */
  ruleId?: string;
  ruleName?: string;
}

const OPERATORS: Record<ConditionOperator, (left: Prisma.Decimal, right: Prisma.Decimal) => boolean> = {
  ">": (l, r) => l.greaterThan(r),
  ">=": (l, r) => l.greaterThanOrEqualTo(r),
  "<": (l, r) => l.lessThan(r),
  "<=": (l, r) => l.lessThanOrEqualTo(r),
  "==": (l, r) => l.equals(r),
};

export function roundAmount(value: Prisma.Decimal, mode: RoundingModeValue, scale: number): Prisma.Decimal {
  const rounding =
    mode === "UP"
      ? Prisma.Decimal.ROUND_UP
      : mode === "DOWN"
        ? Prisma.Decimal.ROUND_DOWN
        : Prisma.Decimal.ROUND_HALF_UP;
  return value.toDecimalPlaces(scale, rounding);
}

/** The values a formula can read, derived from the calculation inputs. */
function variableValues(
  inputs: CalculationInputs,
  value: Prisma.Decimal,
): Partial<Record<FormulaVariable, Prisma.Decimal>> {
  return {
    base_amount: inputs.baseAmount,
    hourly_rate: inputs.hourlyRate,
    daily_rate: inputs.dailyRate,
    hours: inputs.hours,
    overtime_hours: inputs.overtimeHours,
    days: inputs.days,
    value,
  };
}

function defined(
  values: Partial<Record<FormulaVariable, Prisma.Decimal>>,
): Partial<Record<FormulaVariable, Prisma.Decimal>> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as Partial<
    Record<FormulaVariable, Prisma.Decimal>
  >;
}

/** A rule matches when every condition holds. An unset input makes the condition fail. */
function ruleMatches(
  rule: CalculationRule,
  values: Partial<Record<FormulaVariable, Prisma.Decimal>>,
): boolean {
  return rule.conditions.every((condition) => {
    const left = values[condition.variable];
    if (left === undefined) return false;
    return OPERATORS[condition.operator](left, new Prisma.Decimal(condition.value));
  });
}

/**
 * Computes one component amount for one employee.
 *
 * - The assignment's own value replaces the component default. The component is not changed.
 * - A method override applies only when the component allows it (checked by the caller).
 * - FORMULA picks the first matching rule, in priority order, then rounds it.
 */
export function calculateComponent(
  component: ComponentForCalculation,
  assignment: AssignmentForCalculation,
  inputs: CalculationInputs,
): CalculationResult {
  const method = assignment.calculationMethodOverride ?? component.calculationMethod;
  const value = assignment.assignedValue ?? component.defaultValue;

  switch (method) {
    case "FIXED_AMOUNT":
      return { amount: value, method };
    case "PER_HOUR": {
      const rate = inputs.hourlyRate;
      const hours = inputs.hours;
      if (!rate || !hours) throw new Error("Hourly rate and hours are required for a per-hour component.");
      return { amount: value.times(hours), method };
    }
    case "PER_DAY": {
      if (!inputs.days) throw new Error("Days are required for a per-day component.");
      return { amount: value.times(inputs.days), method };
    }
    case "PERCENTAGE":
      return { amount: inputs.baseAmount.times(value).dividedBy(100), method };
    case "MULTIPLIER":
      return { amount: inputs.baseAmount.times(value), method };
    case "FORMULA": {
      const values = defined(variableValues(inputs, value));
      const candidates = (component.rules ?? []).slice().sort((a, b) => a.priority - b.priority);
      const rule = candidates.find((candidate) => ruleMatches(candidate, values));
      if (!rule) throw new Error("No formula rule matches these inputs.");
      const ast: Node = parseFormula(rule.formula);
      const raw = evaluateFormula(ast, values);
      return {
        amount: roundAmount(raw, rule.roundingMode, rule.roundingScale),
        method,
        ruleId: rule.id,
        ruleName: rule.name,
      };
    }
  }
}

/** Checks a formula and its conditions at save time. Returns a message, or null when valid. */
export function validateRule(formula: string, conditions: RuleCondition[]): string | null {
  try {
    const ast = parseFormula(formula);
    variablesOf(ast); // Parsing already rejects unknown names; this confirms the walk works.
  } catch (error) {
    return error instanceof Error ? error.message : "The formula is not valid.";
  }
  for (const condition of conditions) {
    try {
      new Prisma.Decimal(condition.value);
    } catch {
      return `The condition value "${condition.value}" is not a number.`;
    }
  }
  return null;
}

export function formulaVariables(formula: string): FormulaVariable[] {
  return variablesOf(parseFormula(formula));
}
