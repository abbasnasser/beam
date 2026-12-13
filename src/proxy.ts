import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

import { AUTH_COOKIE_PREFIX } from "@/lib/auth/constants";

/**
 * Optimistic check only: send visitors without a session cookie to the login
 * page before rendering protected areas. It does NOT validate the session or
 * any permission; the data access layer does that on every request.
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX })) {
    return NextResponse.next();
  }
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/platform/:path*", "/workspace/:path*", "/workspaces"],
};
