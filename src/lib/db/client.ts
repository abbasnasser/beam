import "server-only";

import { getServerEnv } from "@/config/env";
import type { PrismaClient } from "@/generated/prisma/client";

import { createPrismaClient } from "./create-client";

/**
 * Shared Prisma client (one connection pool per server process).
 *
 * In development, Next.js hot reloading re-evaluates modules; caching the
 * instance on `globalThis` prevents a new pool from being opened on every
 * reload. The client is created lazily so that importing this module never
 * requires DATABASE_URL at build time.
 *
 * Tenant-owned data must not be queried through this client directly from
 * feature code once tenancy lands: use the tenant-scoped helpers in
 * `@/lib/tenancy` (see docs/architecture/MULTI_TENANCY.md).
 */
const globalForPrisma = globalThis as unknown as { __shiftpayPrisma?: PrismaClient };

export function getDb(): PrismaClient {
  if (globalForPrisma.__shiftpayPrisma) {
    return globalForPrisma.__shiftpayPrisma;
  }

  const env = getServerEnv();
  const client = createPrismaClient({
    connectionString: env.DATABASE_URL,
    logQueries: env.NODE_ENV === "development" && env.LOG_LEVEL === "debug",
  });

  // Cached in every environment: in production it keeps one pool per process,
  // in development it also survives hot module reloads.
  globalForPrisma.__shiftpayPrisma = client;
  return client;
}
