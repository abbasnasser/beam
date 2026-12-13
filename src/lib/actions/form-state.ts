import { getRequestMeta } from "@/lib/auth/session";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logging";
import type { FieldErrors } from "@/lib/validation";

/** State returned by form-bound server actions (rendered via useActionState). */
export interface FormState {
  status?: "saved" | "error";
  message?: string;
  fieldErrors?: FieldErrors;
}

/** Converts a submitted form into a plain object of trimmed strings. */
export function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") values[key] = value.trim();
  }
  return values;
}

/** Checkboxes are absent from the form when unchecked. */
export function checkbox(formData: FormData, name: string): boolean {
  return formData.get(name) === "on";
}

/**
 * Runs a mutation and turns AppErrors into user-facing form state. Unexpected
 * errors are logged with detail and replaced by a generic message.
 */
export async function runFormAction(
  label: string,
  work: (meta: Awaited<ReturnType<typeof getRequestMeta>>) => Promise<unknown>,
  successMessage: string,
): Promise<FormState> {
  try {
    await work(await getRequestMeta());
    return { status: "saved", message: successMessage };
  } catch (error) {
    if (isAppError(error) && error.code !== "INTERNAL_ERROR") {
      const details = error.details as { fieldErrors?: FieldErrors } | undefined;
      return { status: "error", message: error.message, fieldErrors: details?.fieldErrors };
    }
    logger.error(`${label} failed`, { error });
    return { status: "error", message: "Something went wrong. Try again." };
  }
}
