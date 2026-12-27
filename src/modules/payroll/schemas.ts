import { z } from "zod";

export const SHORTFALL_POLICIES = ["PAY_FULL", "DEDUCT_ABSENCE", "DEDUCT_ABSENCE_AND_LATENESS"] as const;

const reason = z.string().trim().min(3, "Give a reason of at least 3 characters.").max(500);

/** A deliberate yes or no. A missing answer is an error, never "no". */
const choice = z.enum(["yes", "no"], { message: "Choose yes or no." }).transform((value) => value === "yes");

export const payrollSettingsSchema = z.object({
  overtimeMultiplier: z
    .string({ message: "Enter an overtime multiplier." })
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter a multiplier such as 1.5, or 0 if overtime is not paid."),
  monthlyShortfallPolicy: z.enum(SHORTFALL_POLICIES, { message: "Choose a rule." }),
  approvedLeavePaid: choice,
  prorateFixedComponents: choice,
});

export const createRunSchema = z.object({
  year: z.coerce.number().int().min(2000, "Enter a valid year.").max(2100, "Enter a valid year."),
  month: z.coerce.number().int().min(1, "Choose a month.").max(12, "Choose a month."),
});

export const adjustmentSchema = z.object({
  type: z.enum(["EARNING", "DEDUCTION"], { message: "Choose a type." }),
  amount: z
    .string({ message: "Enter an amount." })
    .trim()
    .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimal places.")
    .refine((value) => Number(value) > 0, "Enter an amount above zero."),
  reason,
});

export const reasonSchema = z.object({ reason });
