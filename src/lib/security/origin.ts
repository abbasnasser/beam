import "server-only";

import { getServerEnv } from "@/config/env";
import { AppError } from "@/lib/errors/app-error";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated route handlers.
 *
 * Session cookies are SameSite=Lax, which already blocks most cross-site
 * POSTs; this check additionally requires state-changing requests to carry an
 * Origin header equal to APP_URL's origin. (Server Actions get the same check
 * from Next.js, and /api/auth/* from Better Auth's trustedOrigins.)
 */
export function assertSameOrigin(request: Request): void {
  if (SAFE_METHODS.has(request.method)) {
    return;
  }
  const expected = new URL(getServerEnv().APP_URL).origin;
  const origin = request.headers.get("origin");
  if (origin !== expected) {
    throw new AppError("FORBIDDEN", "Cross-origin request rejected.");
  }
}

/** Parses a JSON body, turning malformed JSON into a VALIDATION_ERROR. */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Request body must be valid JSON.");
  }
}
