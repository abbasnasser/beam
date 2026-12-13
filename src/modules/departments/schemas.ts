import { z } from "zod";

import { paginationSchema } from "@/lib/validation";

export const DEPARTMENT_STATUSES = ["ACTIVE", "INACTIVE"] as const;

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{1,19}$/, "Use 2-20 letters, numbers, hyphens or underscores.");

const optionalText = (max: number) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(max).optional());

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(120),
  code: codeSchema,
  description: optionalText(500),
});

/** The code is fixed after creation. */
export const updateDepartmentSchema = createDepartmentSchema.omit({ code: true });

export const setDepartmentStatusSchema = z.object({ status: z.enum(DEPARTMENT_STATUSES) });

export const assignDepartmentManagerSchema = z.object({
  /** Null clears the manager. */
  managerEmployeeId: z.uuid().nullable(),
});

export const listDepartmentsQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(DEPARTMENT_STATUSES).optional(),
});

export type CreateDepartmentData = z.output<typeof createDepartmentSchema>;
export type UpdateDepartmentData = z.output<typeof updateDepartmentSchema>;
