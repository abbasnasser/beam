import { toNextJsHandler } from "better-auth/next-js";

import { getAuth } from "@/lib/auth/auth";

/**
 * Better Auth endpoints (/api/auth/sign-in/email, /sign-out, /get-session,
 * /request-password-reset, /reset-password, ...). Rate limiting and origin
 * checks are applied inside Better Auth. Sign-up is disabled.
 */
export async function GET(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).POST(request);
}
