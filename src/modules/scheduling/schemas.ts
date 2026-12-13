import { z } from "zod";

export const SHIFT_TYPES = ["DAY", "NIGHT", "OVERNIGHT", "CUSTOM", "FLEXIBLE", "NON_WORKING"] as const;

const hhmm = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 08:00 or 22:30.");

const yearMonthDay = z.iso.date("Use a valid date (YYYY-MM-DD).");

export const shiftTemplateSchema = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9][A-Z0-9_-]*$/, "Use letters, numbers, hyphens and underscores."),
  description: z.string().trim().max(500).optional(),
  startTime: hhmm,
  endTime: hhmm,
  breakMinutes: z.coerce.number().int().min(0).max(240).default(0),
  paidBreakMinutes: z.coerce.number().int().min(0).max(240).default(0),
  shiftType: z.enum(SHIFT_TYPES, { message: "Choose a shift type." }),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour such as #84cc16.")
    .default("#84cc16"),
});

export const availabilitySchema = z.object({
  maxMonthlyHours: z.coerce.number().min(0).max(744).nullable(),
  contractualMonthlyHours: z.coerce.number().min(0).max(744).nullable(),
  minRestHours: z.coerce.number().min(0).max(24),
  maxConsecutiveDays: z.coerce.number().int().min(1).max(31),
  preferredWeekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  unavailableDates: z.array(yearMonthDay).max(366).default([]),
  preferredShiftTypes: z.array(z.enum(SHIFT_TYPES)).max(6).default([]),
});

export const leaveRequestSchema = z
  .object({
    startDate: yearMonthDay,
    endDate: yearMonthDay,
    reason: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "The end date cannot be before the start date.",
    path: ["endDate"],
  });

export const staffingRequirementSchema = z
  .object({
    shiftTemplateId: z.uuid("Choose a shift template."),
    jobTypeId: z.uuid().optional(),
    weekday: z.coerce.number().int().min(0).max(6).optional(),
    minHeadcount: z.coerce.number().int().min(0).max(200),
    maxHeadcount: z.coerce.number().int().min(0).max(200).optional(),
  })
  .refine((v) => v.maxHeadcount === undefined || v.maxHeadcount >= v.minHeadcount, {
    message: "The maximum cannot be below the minimum.",
    path: ["maxHeadcount"],
  });

export const createScheduleSchema = z.object({
  departmentId: z.uuid("Choose a department."),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

export const assignmentSchema = z.object({
  employeeId: z.uuid("Choose an employee."),
  shiftTemplateId: z.uuid("Choose a shift template."),
  workDate: yearMonthDay,
});

export const reasonSchema = z.object({ comment: z.string().trim().max(500).optional() });
