import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

import { E2E_ENV, E2E_PORT } from "./e2e-env";
import { prepareTestDatabase } from "./test-database";

let server: ChildProcess | undefined;

/**
 * Vitest globalSetup for HTTP tests: resets the test database and starts the
 * production build (`npm run build` first) against it on E2E_PORT.
 */
export default async function setup(): Promise<() => Promise<void>> {
  if (!existsSync(".next/BUILD_ID")) {
    throw new Error("Run `npm run build` before the e2e tests.");
  }
  await prepareTestDatabase(E2E_ENV.DATABASE_URL);

  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(E2E_PORT)], {
    env: { ...process.env, ...E2E_ENV },
    stdio: "ignore",
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://localhost:${E2E_PORT}/api/health`);
      if (response.ok) {
        return async () => {
          server?.kill();
        };
      }
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  server.kill();
  throw new Error("The app did not become healthy within 60 seconds.");
}
