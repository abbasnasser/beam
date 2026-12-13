import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";

export interface CreatePrismaClientOptions {
  connectionString: string;
  /** Log Prisma warnings/errors (and queries when true) through the console. */
  logQueries?: boolean;
}

/**
 * Builds a Prisma client backed by the node-postgres driver adapter.
 *
 * Framework-agnostic so CLI scripts can reuse it. Application code must use the
 * shared singleton from `@/lib/db` instead of calling this directly, because
 * every client owns its own connection pool.
 */
export function createPrismaClient({
  connectionString,
  logQueries = false,
}: CreatePrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({
    adapter,
    log: logQueries ? ["query", "warn", "error"] : ["warn", "error"],
  });
}
