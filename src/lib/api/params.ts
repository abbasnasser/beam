import { AppError } from "@/lib/errors/app-error";

/**
 * Pure request-parsing helpers for the API routes. No server-only imports, so they are unit-tested.
 */

/** Reads a JSON body. An empty body is treated as {} so optional-body actions work. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("VALIDATION_ERROR", "The request body must be valid JSON.");
  }
}

/** Reads an integer query parameter, or fails with a validation error. */
export function intParam(url: string, name: string): number {
  const raw = new URL(url).searchParams.get(name);
  const value = raw === null ? Number.NaN : Number(raw);
  if (!Number.isInteger(value))
    throw new AppError("VALIDATION_ERROR", `Query parameter "${name}" must be an integer.`);
  return value;
}

/** Reads a body field that must be one of the given values. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new AppError("VALIDATION_ERROR", `"${field}" must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

/** Reads a required string field from a parsed body. */
export function stringField(body: unknown, field: string): string {
  const value = body && typeof body === "object" ? (body as Record<string, unknown>)[field] : undefined;
  if (typeof value !== "string" || value.length === 0)
    throw new AppError("VALIDATION_ERROR", `"${field}" is required.`);
  return value;
}
