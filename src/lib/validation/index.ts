import { z } from "zod";

import { AppError } from "@/lib/errors/app-error";

/**
 * Validation conventions.
 *
 * - Every boundary (route handler, server action, form, job payload) parses
 *   untrusted input with a Zod schema before it reaches a service.
 * - Schemas live next to the module that owns them
 *   (e.g. `src/modules/<module>/schemas.ts`); shared primitives live here.
 * - Services receive already-parsed, typed input and never re-read raw input.
 * - Validation failures become `AppError("VALIDATION_ERROR")` with
 *   field-level details that are safe to show to the user.
 */

export type FieldErrors = Record<string, string[]>;

export function toFieldErrors(error: z.ZodError): FieldErrors {
  const fieldErrors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return fieldErrors;
}

/** Parses input or throws a VALIDATION_ERROR carrying field-level details. */
export function parseOrThrow<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
  message = "The submitted data is invalid.",
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError("VALIDATION_ERROR", message, {
      details: { fieldErrors: toFieldErrors(result.error) },
    });
  }
  return result.data;
}

/** Shared primitives. Domain-specific schemas belong to their module. */
export const idSchema = z.uuid();

export const slugSchema = z
  .string()
  .trim()
  .min(3)
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens.");

export const emailSchema = z.email().trim().toLowerCase().max(254);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type Pagination = z.infer<typeof paginationSchema>;
