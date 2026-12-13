/**
 * Application error conventions.
 *
 * - Services and policies throw `AppError` for expected failures
 *   (validation, not found, forbidden, conflict...).
 * - Anything else is treated as an unexpected internal error: it is logged
 *   with full detail on the server and returned to clients as a generic
 *   message, so stack traces, SQL and tenant data never leak.
 */

export const ERROR_CODES = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface AppErrorOptions {
  /** Safe, structured detail for clients (e.g. field-level validation issues). */
  details?: unknown;
  /** Underlying error, kept for server-side logs only. */
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CODES[code];
    this.details = options.details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Shape of every error body returned by route handlers and server actions. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

const GENERIC_MESSAGE = "Something went wrong. Please try again.";

/** Converts any thrown value into a client-safe error body and HTTP status. */
export function toErrorBody(error: unknown): { status: number; body: ErrorBody } {
  if (isAppError(error) && error.code !== "INTERNAL_ERROR") {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
    };
  }
  return {
    status: 500,
    body: { error: { code: "INTERNAL_ERROR", message: GENERIC_MESSAGE } },
  };
}
