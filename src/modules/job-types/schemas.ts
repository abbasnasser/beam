import { z } from "zod";

import { paginationSchema } from "@/lib/validation";

/** Organization-defined job classifications. Nothing is hard-coded per profession. */
export const EMPLOYMENT_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY"] as const;
export const JOB_TYPE_STATUSES = ["ACTIVE", "INACTIVE"] as const;

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{1,19}$/, "Use 2-20 letters, numbers, hyphens or underscores.");

export const createJobTypeSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(120),
  code: codeSchema,
  description: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(500).optional()),
  defaultEmploymentType: z.enum(EMPLOYMENT_TYPES),
});

/** The code is fixed after creation (it is referenced by history and imports). */
export const updateJobTypeSchema = createJobTypeSchema.omit({ code: true });

export const setJobTypeStatusSchema = z.object({
  status: z.enum(JOB_TYPE_STATUSES),
});

export const listJobTypesQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(JOB_TYPE_STATUSES).optional(),
});

export type CreateJobTypeData = z.output<typeof createJobTypeSchema>;
export type UpdateJobTypeData = z.output<typeof updateJobTypeSchema>;
