/**
 * Attendance worker. Processes queued attendance jobs one at a time.
 *
 * Run (from the repo root):
 *   NODE_OPTIONS="--require ./scripts/stub-server-only.cjs" npx tsx --env-file=.env scripts/attendance-worker.ts
 *
 * The stub lets server-only modules load outside Next.js. CSV jobs need no API key.
 * Image jobs need DEEPSEEK_API_KEY in .env; without it they fail with a clear message.
 */
import { createPrismaClient } from "@/lib/db/create-client";
import { createDeepSeekProvider, type AttendanceAIProvider } from "@/modules/attendance/ai-provider";
import { processAttendanceJob } from "@/modules/attendance/service";

const db = createPrismaClient({ connectionString: process.env.DATABASE_URL! });

function buildProvider(): AttendanceAIProvider {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return {
      name: "deepseek",
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-flash",
      async complete() {
        const { AiProviderError } = await import("@/modules/attendance/ai-provider");
        throw new AiProviderError("DEEPSEEK_API_KEY is not set.", false, null);
      },
    };
  }
  return createDeepSeekProvider({
    apiKey,
    baseUrl: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
    model: process.env.DEEPSEEK_MODEL ?? "deepseek-flash",
  });
}

async function main() {
  const provider = buildProvider();
  console.log(`attendance worker started (AI provider: ${provider.name}, model: ${provider.model})`);
  const stop = () => {
    console.log("stopping after the current job");
    void db.$disconnect().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  for (;;) {
    const next = await db.attendanceAIJob.findFirst({
      where: { status: "QUEUED" },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (!next) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      continue;
    }
    const result = await processAttendanceJob(db, next.id, provider);
    console.log(`job ${next.id}: ${result.status}${result.error ? ` (${result.error})` : ""}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
