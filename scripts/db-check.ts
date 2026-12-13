/**
 * Database connectivity check: `npm run db:check`.
 * Exits 0 when PostgreSQL answers, 1 otherwise. Never prints the URL.
 */
import "dotenv/config";

import { parseServerEnv } from "../src/config/env.schema";
import { createPrismaClient } from "../src/lib/db/create-client";
import { checkDatabaseHealth } from "../src/lib/db/health";

async function main(): Promise<void> {
  const env = parseServerEnv(process.env);
  const db = createPrismaClient({ connectionString: env.DATABASE_URL });
  try {
    const health = await checkDatabaseHealth(db, (error) => {
      console.error("Connection error:", error instanceof Error ? error.message : error);
    });
    if (health.status === "ok") {
      console.log(`Database reachable (${health.latencyMs} ms).`);
      return;
    }
    console.error(`${health.message} (${health.latencyMs} ms).`);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
