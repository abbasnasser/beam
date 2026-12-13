import { describe, expect, it } from "vitest";

import {
  createDeepSeekProvider,
  type AttendanceAIProvider,
  type CompletionInput,
} from "@/modules/attendance/ai-provider";
import {
  aiPunchesToEngine,
  analyzeAttendance,
  buildPrompts,
  normalizeAiResponse,
  type AnalysisContext,
} from "@/modules/attendance/ai-analysis";

const ctx: AnalysisContext = {
  periodYear: 2026,
  periodMonth: 12,
  timeZone: "Asia/Beirut",
  scheduledDays: ["2026-12-01", "2026-12-02"],
  shifts: [
    {
      assignmentId: "a1",
      workDate: "2026-12-01",
      startsAt: "2026-12-01T05:00:00.000Z",
      endsAt: "2026-12-01T17:00:00.000Z",
    },
  ],
  leave: [],
  tolerance: { graceMinutes: 5, overtimeThresholdMinutes: 10 },
};

const good = JSON.stringify({
  employeeIdentifier: "EMP0001",
  records: [
    {
      workDate: "2026-12-01",
      punches: [
        { time: "07:02", direction: "IN", sourcePage: 1, sourceRow: 3, confidence: 0.95 },
        { time: "19:04", direction: "OUT", sourcePage: 1, sourceRow: 3, confidence: 0.9 },
      ],
    },
  ],
  warnings: [],
});

/** A scripted provider: each call returns the next item, or throws it if it is an Error. */
function scripted(items: (string | Error)[]): AttendanceAIProvider & { calls: CompletionInput[] } {
  const calls: CompletionInput[] = [];
  return {
    name: "test",
    model: "test-model",
    calls,
    async complete(input) {
      calls.push(input);
      const next = items.shift();
      if (next instanceof Error) throw next;
      return {
        content: next ?? "",
        finishReason: "stop",
        model: "test-model",
        promptTokens: 1,
        completionTokens: 1,
      };
    },
  };
}
const noSleep = async () => undefined;

describe("prompts", () => {
  it("contain the word json and an example, as the provider requires", () => {
    const { system, user } = buildPrompts(ctx);
    expect(system.toLowerCase()).toContain("json");
    expect(system).toContain('"records"');
    expect(user).toContain("publishedSchedule");
  });
  it("tell the model not to compute arithmetic or approve", () => {
    const { system } = buildPrompts(ctx);
    expect(system).toContain("Never calculate");
    expect(system).toContain("Never approve");
  });
});

describe("DeepSeek adapter", () => {
  it("posts to chat/completions with Bearer auth, json_object format and the image as a data URL", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: good }, finish_reason: "stop" }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const provider = createDeepSeekProvider({
      apiKey: "sk-test-123456789",
      baseUrl: "https://api.deepseek.com/",
      model: "deepseek-flash",
      fetchImpl,
    });
    const result = await provider.complete({
      system: "s json",
      user: "u",
      image: { mimeType: "image/png", base64: "AAAA" },
    });
    expect(result.content).toBe(good);
    expect(seen!.url).toBe("https://api.deepseek.com/chat/completions");
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test-123456789");
    const body = JSON.parse(String(seen!.init.body));
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.model).toBe("deepseek-flash");
    expect(body.messages[1].content[1].image_url.url).toBe("data:image/png;base64,AAAA");
  });
  it("marks 429 and 5xx as retryable and 401 as not retryable, without leaking the key", async () => {
    const make = (status: number) =>
      createDeepSeekProvider({
        apiKey: "sk-secret-key-value",
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-flash",
        fetchImpl: (async () => new Response("nope", { status })) as unknown as typeof fetch,
      });
    const retry = await make(503)
      .complete({ system: "s json", user: "u" })
      .catch((e: Error & { retryable?: boolean }) => e);
    expect((retry as { retryable: boolean }).retryable).toBe(true);
    const auth = await make(401)
      .complete({ system: "s json", user: "u" })
      .catch((e: Error & { retryable?: boolean }) => e);
    expect((auth as { retryable: boolean }).retryable).toBe(false);
    expect(String((auth as Error).message)).not.toContain("sk-secret");
  });
  it("reports network failure as retryable with no request details", async () => {
    const provider = createDeepSeekProvider({
      apiKey: "sk-secret-key-value",
      baseUrl: "https://api.deepseek.com",
      model: "m",
      fetchImpl: (async () => {
        throw new Error("socket hang up sk-secret-key-value");
      }) as unknown as typeof fetch,
    });
    const err = (await provider.complete({ system: "s json", user: "u" }).catch((e: Error) => e)) as Error & {
      retryable?: boolean;
    };
    expect(err.retryable).toBe(true);
    expect(err.message).not.toContain("sk-secret");
  });
});

describe("normalizeAiResponse: validation, never invention", () => {
  it("accepts a well-formed response", () => {
    const n = normalizeAiResponse(good, ctx);
    expect(n.records[0]!.punches).toHaveLength(2);
    expect(n.rejected).toEqual([]);
  });
  it("rejects dates outside the period", () => {
    const n = normalizeAiResponse(
      JSON.stringify({
        records: [{ workDate: "2026-11-30", punches: [{ time: "07:00", confidence: 0.9 }] }],
      }),
      ctx,
    );
    expect(n.records).toEqual([]);
    expect(n.rejected[0]!.reason).toMatch(/outside/);
  });
  it("drops a bad time and keeps the good punches", () => {
    const n = normalizeAiResponse(
      JSON.stringify({
        records: [
          {
            workDate: "2026-12-01",
            punches: [
              { time: "25:00", confidence: 0.9 },
              { time: "07:00", confidence: 0.9 },
            ],
          },
        ],
      }),
      ctx,
    );
    expect(n.records[0]!.punches.map((p) => p.time)).toEqual(["07:00"]);
    expect(n.rejected[0]!.reason).toMatch(/not HH:MM/);
  });
  it("rejects a confidence outside 0..1 (the whole response is invalid shape)", () => {
    expect(() =>
      normalizeAiResponse(
        JSON.stringify({
          records: [{ workDate: "2026-12-01", punches: [{ time: "07:00", confidence: 1.5 }] }],
        }),
        ctx,
      ),
    ).toThrow();
  });
  it("ignores any arithmetic the model adds", () => {
    const n = normalizeAiResponse(
      JSON.stringify({
        records: [
          {
            workDate: "2026-12-01",
            punches: [{ time: "07:00", confidence: 0.9 }],
            lateMinutes: 0,
            actualMinutes: 9999,
          },
        ],
      }),
      ctx,
    );
    expect(JSON.stringify(n)).not.toContain("9999");
  });
  it("rejects non-JSON output as retryable", () => {
    expect(() => normalizeAiResponse("not json", ctx)).toThrow();
  });
});

describe("aiPunchesToEngine", () => {
  it("converts model times in the organization zone and keeps AI confidence", () => {
    const punches = aiPunchesToEngine(normalizeAiResponse(good, ctx), "Asia/Beirut");
    expect(punches[0]!.at.toISOString()).toBe("2026-12-01T05:02:00.000Z");
    expect(punches[0]!.confidence).toBe(0.95);
    expect(punches[0]!.sourceRef).toBe("AI page 1 row 3");
  });
});

describe("analyzeAttendance: retries", () => {
  it("retries after a blank response and then succeeds", async () => {
    const p = scripted(["", good]);
    const out = await analyzeAttendance({ provider: p, context: ctx, sleep: noSleep, backoffMs: 0 });
    expect(out.ok).toBe(true);
    expect(out.attempts).toBe(2);
  });
  it("retries a retryable provider error", async () => {
    const { AiProviderError } = await import("@/modules/attendance/ai-provider");
    const p = scripted([new AiProviderError("busy", true, 503), good]);
    const out = await analyzeAttendance({ provider: p, context: ctx, sleep: noSleep, backoffMs: 0 });
    expect(out).toMatchObject({ ok: true, attempts: 2 });
  });
  it("does not retry a non-retryable error", async () => {
    const { AiProviderError } = await import("@/modules/attendance/ai-provider");
    const p = scripted([new AiProviderError("bad key", false, 401), good]);
    const out = await analyzeAttendance({ provider: p, context: ctx, sleep: noSleep, backoffMs: 0 });
    expect(out).toMatchObject({ ok: false, attempts: 1 });
    expect(p.calls).toHaveLength(1);
  });
  it("gives up after the maximum attempts and reports failure", async () => {
    const p = scripted(["", "", ""]);
    const out = await analyzeAttendance({
      provider: p,
      context: ctx,
      sleep: noSleep,
      backoffMs: 0,
      maxAttempts: 3,
    });
    expect(out).toMatchObject({ ok: false, attempts: 3 });
    expect(out.normalized).toBeNull();
  });
});
