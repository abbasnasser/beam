import "server-only";

import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";

import { appConfig } from "@/config/app";
import { getServerEnv } from "@/config/env";
import { recordAudit } from "@/lib/audit";
import { getDb } from "@/lib/db";
import { logger } from "@/lib/logging";

import { AUTH_COOKIE_PREFIX, PASSWORD_POLICY } from "./constants";

function createAuth() {
  const env = getServerEnv();
  const db = getDb();

  return betterAuth({
    appName: appConfig.name,
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Only our own origin may call auth endpoints with cookies (CSRF defence).
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(db, { provider: "postgresql" }),

    emailAndPassword: {
      enabled: true,
      // Organizations and users are provisioned by administrators only.
      disableSignUp: true,
      minPasswordLength: PASSWORD_POLICY.minLength,
      maxPasswordLength: PASSWORD_POLICY.maxLength,
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        // No email provider is configured yet (see docs/architecture/AUTHENTICATION.md).
        // In development the link is logged so the flow can be exercised;
        // in production nothing is logged and an email transport must be added.
        if (env.NODE_ENV === "production") {
          logger.warn("Password reset requested but no email transport is configured", {
            userId: user.id,
          });
          return;
        }
        logger.info("Password reset link (development only)", { userId: user.id, url });
      },
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh expiry at most once a day
    },

    rateLimit: {
      enabled: true, // on in every environment, not only production
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60 * 15, max: 3 },
        "/reset-password": { window: 60 * 15, max: 5 },
      },
    },

    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      // Secure cookies whenever the app is served over HTTPS (always in production).
      useSecureCookies: env.APP_URL.startsWith("https://"),
      database: { generateId: "uuid" },
    },

    databaseHooks: {
      session: {
        create: {
          // Blocks sign-in for suspended, deactivated or deleted accounts.
          before: async (session) => {
            const user = await db.user.findUnique({
              where: { id: session.userId },
              select: { status: true, deletedAt: true },
            });
            if (!user || user.deletedAt || user.status !== "ACTIVE") {
              throw new APIError("FORBIDDEN", { message: "This account is not active." });
            }
          },
          after: async (session) => {
            await db.user.update({ where: { id: session.userId }, data: { lastLoginAt: new Date() } });
            await recordAudit(db, {
              action: "auth.signed_in",
              actorUserId: session.userId,
              entityType: "session",
              entityId: session.id,
              ipAddress: session.ipAddress,
              userAgent: session.userAgent,
            });
          },
        },
      },
    },

    // Lets server actions set auth cookies. Must stay the last plugin.
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __shiftpayAuth?: Auth };

/** Lazily created so builds never need secrets or a database. */
export function getAuth(): Auth {
  globalForAuth.__shiftpayAuth ??= createAuth();
  return globalForAuth.__shiftpayAuth;
}
