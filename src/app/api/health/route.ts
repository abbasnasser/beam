import { connection } from "next/server";

import { checkDatabaseHealth, getDb } from "@/lib/db";
import { logger } from "@/lib/logging";

/**
 * Liveness + database readiness probe.
 * Returns 200 when PostgreSQL answers, 503 otherwise (including when the
 * database is not configured). Exposes no configuration or error detail.
 */
export async function GET(): Promise<Response> {
  await connection(); // always evaluated per request, never prerendered

  const headers = { "Cache-Control": "no-store" };
  try {
    const database = await checkDatabaseHealth(getDb(), (error) =>
      logger.error("Database health check failed", { error }),
    );
    const healthy = database.status === "ok";
    return Response.json(
      { status: healthy ? "ok" : "degraded", database },
      { status: healthy ? 200 : 503, headers },
    );
  } catch (error) {
    // e.g. invalid or missing DATABASE_URL: logged server-side only.
    logger.error("Health check could not run", { error });
    return Response.json(
      { status: "degraded", database: { status: "error", message: "Database is unavailable" } },
      { status: 503, headers },
    );
  }
}
