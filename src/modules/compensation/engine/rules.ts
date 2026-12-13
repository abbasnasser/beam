/**
 * Structured compensation rule evaluator.
 *
 * A rule declares its input variables, the conditions under which it applies,
 * how the amount is calculated (one of the supported calculation methods or
 * a safe formula), a rounding policy, effective dates and a priority. Rules
 * are pure data validated with Zod; evaluation never executes user code.
 *
 * This module only calculates amounts for previews and validation. Payroll
 * processing (periods, runs, approvals) is out of scope until the payroll phase.
 */
import { z } from "zod";

import {
  FormulaError,
  evaluateFormulaAst,
  parseFormula,
  roundHalfUp,
  validateFormula,
  type FormulaVariables,
} from "./formula";

export const CALCULATION_METHODS = [
  "FIXED_AMOUNT",
  "PER_HOUR",
  "PER_DAY",
  "PERCENTAGE",
  "MULTIPLIER",
  "FORMULA",
] as const;
export type CalculationMethod = (typeof CALCULATION_METHODS)[number];

export const ROUNDING_MODES = ["NONE", "HALF_UP", "HALF_EVEN", "UP", "DOWN"] as const;
export type RoundingMode = (typeof ROUNDING_MODES)[number];

const variableName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/, "Use letters, digits, underscores and dots");

export const roundingPolicySchema = z.object({
  mode: z.enum(ROUNDING_MODES).default("HALF_UP"),
  /** Decimal places, 0-6. */
  precision: z.number().int().min(0).max(6).default(2),
});
export type RoundingPolicy = z.infer<typeof roundingPolicySchema>;

export const ruleInputSchema = z.object({
  name: variableName,
  label: z.string().max(120).optional(),
  required: z.boolean().default(true),
  defaultValue: z.number().finite().optional(),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export const CONDITION_OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in"] as const;

export const conditionSchema = z.object({
  variable: variableName,
  operator: z.enum(CONDITION_OPERATORS),
  value: z.union([z.number().finite(), z.array(z.number().finite()).min(1).max(100)]),
});
export type RuleCondition = z.infer<typeof conditionSchema>;

export const conditionGroupSchema = z.object({
  match: z.enum(["all", "any"]).default("all"),
  conditions: z.array(conditionSchema).max(50).default([]),
});
export type RuleConditionGroup = z.infer<typeof conditionGroupSchema>;

/** Parameters for each calculation method. Variable references name rule inputs. */
export const calculationSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("FIXED_AMOUNT"), amount: z.number().finite() }),
  z.object({
    method: z.literal("PER_HOUR"),
    rate: z.number().finite().optional(),
    rateVariable: variableName.optional(),
    hoursVariable: variableName,
  }),
  z.object({
    method: z.literal("PER_DAY"),
    rate: z.number().finite().optional(),
    rateVariable: variableName.optional(),
    daysVariable: variableName,
  }),
  z.object({
    method: z.literal("PERCENTAGE"),
    /** 10 means 10%. */
    percentage: z.number().finite(),
    baseVariable: variableName,
  }),
  z.object({
    method: z.literal("MULTIPLIER"),
    multiplier: z.number().finite(),
    /** Quantity x rate x multiplier, e.g. overtime hours x hourly rate x 1.5. */
    quantityVariable: variableName,
    rate: z.number().finite().optional(),
    rateVariable: variableName.optional(),
  }),
  z.object({ method: z.literal("FORMULA"), formula: z.string().min(1).max(2000) }),
]);
export type RuleCalculation = z.infer<typeof calculationSchema>;

export const compensationRuleDefinitionSchema = z
  .object({
    inputs: z.array(ruleInputSchema).max(50).default([]),
    conditions: conditionGroupSchema.default({ match: "all", conditions: [] }),
    calculation: calculationSchema,
    rounding: roundingPolicySchema.default({ mode: "HALF_UP", precision: 2 }),
  })
  .superRefine((definition, ctx) => {
    const declared = new Set(definition.inputs.map((input) => input.name));
    if (declared.size !== definition.inputs.length) {
      ctx.addIssue({ code: "custom", path: ["inputs"], message: "Input names must be unique" });
    }
    for (const name of referencedVariables(definition)) {
      if (!declared.has(name)) {
        ctx.addIssue({
          code: "custom",
          path: ["calculation"],
          message: `Variable "${name}" is not a declared input`,
        });
      }
    }
    definition.conditions.conditions.forEach((condition, index) => {
      if (!declared.has(condition.variable)) {
        ctx.addIssue({
          code: "custom",
          path: ["conditions", "conditions", index, "variable"],
          message: `Variable "${condition.variable}" is not a declared input`,
        });
      }
      const isList = Array.isArray(condition.value);
      if (condition.operator === "between" && (!isList || (condition.value as number[]).length !== 2)) {
        ctx.addIssue({
          code: "custom",
          path: ["conditions", "conditions", index, "value"],
          message: "between needs [min, max]",
        });
      } else if (condition.operator !== "between" && condition.operator !== "in" && isList) {
        ctx.addIssue({
          code: "custom",
          path: ["conditions", "conditions", index, "value"],
          message: "Expected a single number",
        });
      }
    });
    const calc = definition.calculation;
    if (
      (calc.method === "PER_HOUR" || calc.method === "PER_DAY" || calc.method === "MULTIPLIER") &&
      calc.rate === undefined &&
      calc.rateVariable === undefined
    ) {
      ctx.addIssue({ code: "custom", path: ["calculation"], message: "Provide a rate or a rate variable" });
    }
    if (calc.method === "FORMULA") {
      const result = validateFormula(calc.formula, declared);
      result.errors.forEach((message) =>
        ctx.addIssue({ code: "custom", path: ["calculation", "formula"], message }),
      );
    }
  });
export type CompensationRuleDefinition = z.infer<typeof compensationRuleDefinitionSchema>;

function referencedVariables(definition: Pick<CompensationRuleDefinition, "calculation">): string[] {
  const calc = definition.calculation;
  switch (calc.method) {
    case "FIXED_AMOUNT":
    case "FORMULA": // validated separately (needs parsing)
      return [];
    case "PER_HOUR":
      return [calc.hoursVariable, calc.rateVariable].filter((v): v is string => !!v);
    case "PER_DAY":
      return [calc.daysVariable, calc.rateVariable].filter((v): v is string => !!v);
    case "PERCENTAGE":
      return [calc.baseVariable];
    case "MULTIPLIER":
      return [calc.quantityVariable, calc.rateVariable].filter((v): v is string => !!v);
  }
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export function applyRounding(value: number, policy: RoundingPolicy): number {
  const { mode, precision } = policy;
  if (mode === "NONE") return value;
  const factor = 10 ** precision;
  // Normalise floating-point noise before directional rounding.
  const shifted = Number((value * factor).toPrecision(15));
  switch (mode) {
    case "HALF_UP":
      return roundHalfUp(value, precision);
    case "UP":
      return Math.ceil(shifted) / factor;
    case "DOWN":
      return Math.floor(shifted) / factor;
    case "HALF_EVEN": {
      const floor = Math.floor(shifted);
      const diff = shifted - floor;
      const rounded = diff > 0.5 ? floor + 1 : diff < 0.5 ? floor : floor % 2 === 0 ? floor : floor + 1;
      return rounded / factor;
    }
  }
}

function resolveInputs(inputs: RuleInput[], supplied: FormulaVariables): Record<string, number> {
  const resolved: Record<string, number> = Object.create(null);
  for (const input of inputs) {
    const has = Object.prototype.hasOwnProperty.call(supplied, input.name);
    const value = has ? supplied[input.name] : input.defaultValue;
    if (value === undefined) {
      if (input.required) throw new FormulaError(`Missing required input "${input.name}"`);
      resolved[input.name] = 0;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new FormulaError(`Input "${input.name}" must be a finite number`);
    }
    resolved[input.name] = value;
  }
  return resolved;
}

function conditionHolds(condition: RuleCondition, values: Record<string, number>): boolean {
  const actual = values[condition.variable] ?? 0;
  const v = condition.value;
  switch (condition.operator) {
    case "eq":
      return actual === v;
    case "neq":
      return actual !== v;
    case "gt":
      return actual > (v as number);
    case "gte":
      return actual >= (v as number);
    case "lt":
      return actual < (v as number);
    case "lte":
      return actual <= (v as number);
    case "between": {
      const [lo, hi] = v as number[];
      return actual >= lo! && actual <= hi!;
    }
    case "in":
      return (Array.isArray(v) ? v : [v]).includes(actual);
  }
}

function rateOf(calc: { rate?: number; rateVariable?: string }, values: Record<string, number>): number {
  return calc.rateVariable !== undefined ? values[calc.rateVariable]! : calc.rate!;
}

function calculate(calc: RuleCalculation, values: Record<string, number>): number {
  switch (calc.method) {
    case "FIXED_AMOUNT":
      return calc.amount;
    case "PER_HOUR":
      return values[calc.hoursVariable]! * rateOf(calc, values);
    case "PER_DAY":
      return values[calc.daysVariable]! * rateOf(calc, values);
    case "PERCENTAGE":
      return (values[calc.baseVariable]! * calc.percentage) / 100;
    case "MULTIPLIER":
      return values[calc.quantityVariable]! * rateOf(calc, values) * calc.multiplier;
    case "FORMULA":
      return evaluateFormulaAst(parseFormula(calc.formula), values);
  }
}

export type RuleEvaluation =
  | { applied: true; rawAmount: number; amount: number; inputs: Record<string, number> }
  | { applied: false; reason: "CONDITIONS_NOT_MET"; inputs: Record<string, number> };

/**
 * Evaluates one rule definition against the supplied inputs. Only declared
 * inputs are visible to the calculation; anything else passed in is ignored.
 */
export function evaluateRuleDefinition(
  definition: CompensationRuleDefinition,
  supplied: FormulaVariables,
): RuleEvaluation {
  const values = resolveInputs(definition.inputs, supplied);
  const inputs = { ...values };
  const { match, conditions } = definition.conditions;
  if (conditions.length > 0) {
    const results = conditions.map((condition) => conditionHolds(condition, values));
    const ok = match === "all" ? results.every(Boolean) : results.some(Boolean);
    if (!ok) return { applied: false, reason: "CONDITIONS_NOT_MET", inputs };
  }
  const rawAmount = calculate(definition.calculation, values);
  if (!Number.isFinite(rawAmount)) throw new FormulaError("Calculated amount is not a finite number");
  return { applied: true, rawAmount, amount: applyRounding(rawAmount, definition.rounding), inputs };
}

export interface EffectiveRule {
  id: string;
  priority: number;
  active: boolean;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
  definition: CompensationRuleDefinition;
}

/** Whether a rule is active and in effect on the given date (until-date inclusive). */
export function isRuleInEffect(
  rule: Pick<EffectiveRule, "active" | "effectiveFrom" | "effectiveUntil">,
  asOf: Date,
): boolean {
  if (!rule.active) return false;
  if (asOf < rule.effectiveFrom) return false;
  return rule.effectiveUntil === null || asOf <= rule.effectiveUntil;
}

/**
 * Selects the rule that applies on a date: active, in effect, conditions met,
 * lowest priority number first (1 beats 10). Ties break on id for determinism.
 */
export function evaluateFirstApplicableRule(rules: EffectiveRule[], supplied: FormulaVariables, asOf: Date) {
  const candidates = rules
    .filter((rule) => isRuleInEffect(rule, asOf))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const rule of candidates) {
    const result = evaluateRuleDefinition(rule.definition, supplied);
    if (result.applied) return { ruleId: rule.id, ...result };
  }
  return null;
}
