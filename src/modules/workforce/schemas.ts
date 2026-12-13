import { z } from "zod";

import { emailSchema, paginationSchema } from "@/lib/validation";

export const EMPLOYMENT_STATUSES = ["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED"] as const;
export const EMPLOYMENT_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY"] as const;
export const GENDERS = ["FEMALE", "MALE", "OTHER", "PREFER_NOT_TO_SAY"] as const;

const emptyToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

/** Calendar date as YYYY-MM-DD, stored as a UTC-midnight date. */
const dateSchema = z.iso
  .date("Use a valid date (YYYY-MM-DD).")
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{6,20}$/, "Enter a valid phone number.");

const optionalPhone = z.preprocess(emptyToUndefined, phoneSchema.optional());
const optionalText = (max: number) => z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());
const nameSchema = z.string().trim().min(2, "Enter at least 2 characters.").max(80);

const employeeNumberSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .max(32)
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, "Use letters, numbers and hyphens.")
    .optional(),
);

const uuidOptional = z.preprocess(emptyToUndefined, z.uuid().optional());

/** Personal information (Personal tab, creation step 1). */
const personalFields = {
  firstName: nameSchema,
  lastName: nameSchema,
  middleName: optionalText(80),
  dateOfBirth: dateSchema.refine((date) => date.getTime() < Date.now(), "Date of birth must be in the past."),
  gender: z.preprocess(emptyToUndefined, z.enum(GENDERS).optional()),
};

/** Contact information (creation step 2, Contact update). */
const contactFields = {
  phone: phoneSchema,
  secondaryPhone: optionalPhone,
  email: emailSchema,
  address: optionalText(300),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: optionalPhone,
  emergencyContactRelation: optionalText(60),
};

export const createEmployeeSchema = z.object({
  ...personalFields,
  ...contactFields,
  employeeNumber: employeeNumberSchema,
  hireDate: dateSchema,
  employmentType: z.enum(EMPLOYMENT_TYPES),
  /** Creation step 4: department and job type. Both optional. */
  primaryDepartmentId: uuidOptional,
  jobTypeId: uuidOptional,
  notes: optionalText(2000),
});

export const updateEmployeeProfileSchema = z.object({
  ...personalFields,
  hireDate: dateSchema,
  employmentType: z.enum(EMPLOYMENT_TYPES),
  notes: optionalText(2000),
});

export const updateContactSchema = z.object(contactFields);

export const changeEmploymentStatusSchema = z.object({
  status: z.enum(EMPLOYMENT_STATUSES),
  /** Date the change takes effect. For TERMINATED this is the termination date. */
  effectiveDate: dateSchema,
});

export const transferDepartmentSchema = z.object({
  departmentId: z.uuid("Choose a department."),
  effectiveDate: dateSchema,
});

export const addDepartmentAssignmentSchema = z.object({
  departmentId: z.uuid("Choose a department."),
  startDate: dateSchema,
  isPrimary: z.boolean().default(false),
});

export const changeJobTypeSchema = z.object({
  /** Null removes the job type. Changing it never alters compensation or employment type. */
  jobTypeId: z.uuid().nullable(),
});

export const linkAccountSchema = z.object({
  userId: z.uuid("Choose an account."),
});

export const setPortalAccessSchema = z.object({
  enabled: z.boolean(),
});

export const listEmployeesQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  departmentId: z.uuid().optional(),
  jobTypeId: z.uuid().optional(),
  employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
  archived: z.enum(["true", "false"]).optional(),
});

export type CreateEmployeeData = z.output<typeof createEmployeeSchema>;
export type UpdateEmployeeProfileData = z.output<typeof updateEmployeeProfileSchema>;
export type UpdateContactData = z.output<typeof updateContactSchema>;

export const updateWorkforceSettingsSchema = z.object({
  multipleDepartmentAssignments: z.boolean(),
  employeeNumberPrefix: z
    .string()
    .trim()
    .max(10)
    .regex(/^[A-Za-z0-9-]*$/, "Use letters, numbers and hyphens."),
  employeeNumberDigits: z.coerce.number().int().min(3).max(10),
  defaultEmploymentType: z.enum(EMPLOYMENT_TYPES),
});

export type UpdateWorkforceSettingsData = z.output<typeof updateWorkforceSettingsSchema>;
