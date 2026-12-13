import type { PrismaClient } from "@/generated/prisma/client";

export type DatabaseHealth =
  { status: "ok"; latencyMs: number } | { status: "error"; latencyMs: number; message: string };

/**
 * Runs a trivial query to confirm the database is reachable.
 * The returned message is generic on purpose: driver errors can contain
 * hostnames or user names, so the detail is only logged server-side.
 */
export async function checkDatabaseHealth(
  db: PrismaClient,
  onError?: (error: unknown) => void,
): Promise<DatabaseHealth> {
  const started = performance.now();
  try {
    await db.$queryRaw`SELECT 1`;
    return { status: "ok", latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    onError?.(error);
    return {
      status: "error",
      latencyMs: Math.round(performance.now() - started),
      message: "Database is unreachable",
    };
  }
}
