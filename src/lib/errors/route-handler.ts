import { logger } from "@/lib/logging";

import { isAppError, toErrorBody } from "./app-error";

/**
 * Converts an error thrown inside a route handler into a safe JSON response.
 * Unexpected errors are logged in full; clients only see a generic message.
 */
export function handleRouteError(error: unknown, context: Record<string, unknown> = {}): Response {
  const { status, body } = toErrorBody(error);
  if (status >= 500) {
    logger.error("Unhandled route error", { ...context, error });
  } else if (isAppError(error)) {
    logger.info("Request rejected", { ...context, code: error.code });
  }
  return Response.json(body, { status });
}
