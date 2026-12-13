/** Shared by server config, proxy and client: no secrets here. */
export const AUTH_COOKIE_PREFIX = "shiftpay";

export const PASSWORD_POLICY = {
  minLength: 12,
  maxLength: 128,
} as const;
