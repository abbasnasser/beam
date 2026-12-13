import { getTestDatabaseUrl, prepareTestDatabase } from "./test-database";

/** Vitest globalSetup: reset, migrate and seed the test database once per run. */
export default async function setup(): Promise<void> {
  await prepareTestDatabase(getTestDatabaseUrl());
}
