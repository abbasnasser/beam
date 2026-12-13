/**
 * Authentication boundary types.
 *
 * A *user account* (login identity) is deliberately separate from an
 * *employee record* (workforce data). An employee may exist without a login,
 * and a user may belong to several organizations.
 *
 * Feature code depends only on these types, never on the auth library
 * behind them (Better Auth, see docs/decisions/0002-authentication-approach.md).
 */

/** The authenticated caller, resolved on the server from a validated session. */
export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  email: string;
  name: string;
  /** Platform-level role keys (e.g. SUPER_ADMIN). Empty for organization users. */
  platformRoles: readonly string[];
  /** Effective platform permissions. Never includes organization permissions. */
  platformPermissions: ReadonlySet<string>;
}

/** Request metadata recorded in the audit log. */
export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}
