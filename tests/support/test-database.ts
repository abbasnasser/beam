/**
 * Test database helpers shared by the integration and e2e configs.
 *
 * Tests never touch the development database: they use a sibling database
 * named "<dev database>_test" on the same server (created if missing), which
 * is migrated and seeded (idempotently) before each run. It is never reset
 * automatically; drop it by hand if you want a clean slate.
 */
import { execSync } from "node:child_process";

import "dotenv/config";
import pg from "pg";

export function getTestDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL;
  if (explicit) {
    return explicit;
  }
  const base = process.env.DATABASE_URL;
  if (!base) {
    throw new Error("DATABASE_URL (or TEST_DATABASE_URL) must be set to run integration tests.");
  }
  const url = new URL(base);
  const name = url.pathname.replace(/^\//, "");
  url.pathname = `/${name}_test`;
  return url.toString();
}

export async function prepareTestDatabase(testUrl: string): Promise<void> {
  const url = new URL(testUrl);
  const databaseName = url.pathname.replace(/^\//, "");
  if (!/^[a-zA-Z0-9_]+$/.test(databaseName) || !databaseName.endsWith("_test")) {
    throw new Error(`Refusing to use "${databaseName}": test database names must end with _test.`);
  }

  const admin = new URL(testUrl);
  admin.pathname = "/postgres";
  admin.search = "";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [databaseName]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${databaseName}"`);
    }
  } finally {
    await client.end();
  }

  const env = { ...process.env, DATABASE_URL: testUrl };
  // Non-destructive: apply pending migrations. Tests use unique identifiers,
  // so data left by earlier runs does not interfere.
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  execSync("npx tsx prisma/seed.ts", {
    env: { ...env, SEED_SUPER_ADMIN_EMAIL: "", SEED_SUPER_ADMIN_NAME: "", SEED_SUPER_ADMIN_PASSWORD: "" },
    stdio: "pipe",
  });
}
