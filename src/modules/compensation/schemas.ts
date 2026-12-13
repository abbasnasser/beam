import { z } from "zod";

const emptyToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

export const SALARY_TYPES = ["MONTHLY", "HOURLY", "DAILY", "CUSTOM"] as const;
export const COMPONENT_TYPES = ["ALLOWANCE", "DEDUCTION"] as const;
export const CALCULATION_METHODS = [
  "FIXED_AMOUNT",
  "PER_HOUR",
  "PER_DAY",
  "PERCENTAGE",
  "MULTIPLIER",
  "FORMULA",
] as const;
export const ROUNDING_MODES = ["HALF_UP", "DOWN", "UP"] as const;
export const CONDITION_OPERATORS = [">", ">=", "<", "<=", "=="] as const;
export const CONDITION_VARIABLES = [
  "base_amount",
  "hourly_rate",
  "daily_rate",
  "hours",
  "overtime_hours",
  "days",
  "value",
  "multiplier",
] as const;

/** Calendar date as YYYY-MM-DD, stored as a UTC-midnight date. */
const dateSchema = z.iso
  .date("Use a valid date (YYYY-MM-DD).")
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

/** Non-negative decimal with up to 2 places for money, up to 4 for rates. */
const money = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places.");
const rate = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, "Enter a value with up to 4 decimal places.");

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as USD.");

const code = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, "Enter at least 2 characters.")
  .max(32)
  .regex(/^[A-Z0-9][A-Z0-9_-]*$/, "Use letters, numbers, hyphens and underscores.");

export const recordSalarySchema = z.object({
  salaryType: z.enum(SALARY_TYPES, { message: "Choose a salary type." }),
  baseAmount: money,
  currency: currencySchema,
  effectiveFrom: dateSchema,
});

export const createComponentSchema = z
  .object({
    name: z.string().trim().min(2, "Enter at least 2 characters.").max(80),
    code,
    description: z.preprocess(emptyToUndefined, z.string().trim().max(500).optional()),
    componentType: z.enum(COMPONENT_TYPES, { message: "Choose a type." }),
    calculationMethod: z.enum(CALCULATION_METHODS, { message: "Choose a calculation method." }),
    defaultValue: rate,
    currency: currencySchema,
    taxable: z.boolean().default(false),
    allowMethodOverride: z.boolean().default(false),
  })
  .refine((value) => !(value.calculationMethod === "FORMULA" && value.allowMethodOverride), {
    message: "A formula component cannot allow a method override.",
    path: ["allowMethodOverride"],
  });

export const updateComponentSchema = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(80),
  description: z.preprocess(emptyToUndefined, z.string().trim().max(500).optional()),
  defaultValue: rate,
  taxable: z.boolean().default(false),
  allowMethodOverride: z.boolean().default(false),
  status: z.enum(["ACTIVE", "INACTIVE"]),
});

const conditionSchema = z.object({
  variable: z.enum(CONDITION_VARIABLES),
  operator: z.enum(CONDITION_OPERATORS),
  value: z
    .string()
    .trim()
    .regex(/^-?\d{1,12}(\.\d{1,4})?$/, "Enter a number."),
});

export const createRuleSchema = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(80),
  formula: z.string().trim().min(1, "Enter a formula.").max(300),
  conditions: z.array(conditionSchema).max(5).default([]),
  roundingMode: z.enum(ROUNDING_MODES).default("HALF_UP"),
  roundingScale: z.coerce.number().int().min(0).max(4).default(2),
  priority: z.coerce.number().int().min(1).max(999).default(100),
  effectiveFrom: dateSchema,
});

const optionalDecimal = z.preprocess(emptyToUndefined, rate.optional());
const optionalDecimalValue = z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(744).optional());

export const previewSchema = z.object({
  componentId: z.uuid("Choose a component."),
  date: dateSchema,
  hours: optionalDecimalValue,
  overtimeHours: optionalDecimalValue,
  days: optionalDecimalValue,
  hourlyRate: optionalDecimal,
  dailyRate: optionalDecimal,
});

export const assignComponentSchema = z.object({
  componentId: z.uuid("Choose a component."),
  assignedValue: rate,
  calculationMethodOverride: z.preprocess(
    emptyToUndefined,
    z.enum(CALCULATION_METHODS, { message: "Choose a valid method." }).optional(),
  ),
  effectiveFrom: dateSchema,
});

export const endAssignmentSchema = z.object({
  effectiveUntil: dateSchema,
});

export const updateCompensationSettingsSchema = z.object({
  availableCurrencies: z
    .string()
    .trim()
    .min(3, "Add at least one currency.")
    .transform((value) => [
      ...new Set(
        value
          .split(",")
          .map((item) => item.trim().toUpperCase())
          .filter(Boolean),
      ),
    ])
    .pipe(z.array(currencySchema).min(1).max(10)),
  enabledSalaryTypes: z.array(z.enum(SALARY_TYPES)).min(1, "Enable at least one salary type."),
  standardMonthlyHours: z.coerce.number().min(1).max(744),
  standardDailyHours: z.coerce.number().min(1).max(24),
});
