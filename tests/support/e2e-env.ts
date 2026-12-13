import { getTestDatabaseUrl } from "./test-database";

export const E2E_PORT = 3210;
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;

/** Environment for the server under test and for the test process itself. */
export const E2E_ENV = {
  DATABASE_URL: getTestDatabaseUrl(),
  APP_URL: E2E_ORIGIN,
  BETTER_AUTH_SECRET: "e2e-tests-only-secret-not-used-in-any-environment",
  LOG_LEVEL: "warn",
};
