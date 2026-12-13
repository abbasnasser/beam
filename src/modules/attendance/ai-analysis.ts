import { z } from "zod";

import { dayIn } from "./reconcile";
import {
  AiProviderError,
  type AttendanceAIProvider,
  type CompletionInput,
  type ImageInput,
} from "./ai-provider";
import type { Punch } from "./reconcile";
import { zonedToInstant } from "@/modules/scheduling/time";

/**
 * AI attendance extraction. The model proposes punches from a document image; this
 * module validates every value and never uses model arithmetic. Anything the model
 * cannot read clearly must be returned as uncertain, not invented.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const punchSchema = z.object({
  time: z.string(),
  direction: z.enum(["IN", "OUT", "UNKNOWN"]).default("UNKNOWN"),
  sourcePage: z.number().int().min(1).nullable().optional(),
  sourceRow: z.number().int().min(1).nullable().optional(),
  confidence: z.number().min(0).max(1),
  note: z.string().max(300).nullable().optional(),
});

const recordSchema = z.object({
  workDate: z.string(),
  punches: z.array(punchSchema).max(20),
  uncertaintyNotes: z.string().max(500).nullable().optional(),
});

const responseSchema = z.object({
  employeeIdentifier: z.string().max(100).nullable().optional(),
  records: z.array(recordSchema).max(62),
  warnings: z.array(z.string().max(300)).max(50).default([]),
});

export interface AnalysisContext {
  periodYear: number;
  periodMonth: number;
  timeZone: string;
  scheduledDays: string[]; // YYYY-MM-DD days of the period
  shifts: { assignmentId: string; workDate: string; startsAt: string; endsAt: string }[];
  leave: { startDate: string; endDate: string }[];
  tolerance: { graceMinutes: number; overtimeThresholdMinutes: number };
}

export function buildPrompts(ctx: AnalysisContext): { system: string; user: string } {
  const system = [
    "You read an employee's attendance sheet and extract the punches it records.",
    "Return only a JSON object. The word json is required here and the output must be valid JSON.",
    "Never invent a time. If a value is unclear, return it with a low confidence and explain in note.",
    "Never calculate durations, lateness or overtime. The server does that.",
    "Never approve attendance or change the schedule.",
    "Example output:",
    '{"employeeIdentifier":"EMP0001","records":[{"workDate":"2026-12-01","punches":[{"time":"07:02","direction":"IN","sourcePage":1,"sourceRow":3,"confidence":0.95,"note":null},{"time":"19:04","direction":"OUT","sourcePage":1,"sourceRow":3,"confidence":0.9,"note":null}],"uncertaintyNotes":null}],"warnings":[]}',
  ].join("\n");
  const user = JSON.stringify({
    task: "Extract attendance punches from the attached document for the period below. Output json only.",
    period: { year: ctx.periodYear, month: ctx.periodMonth, timeZone: ctx.timeZone },
    publishedSchedule: ctx.shifts,
    approvedLeave: ctx.leave,
    scheduledDays: ctx.scheduledDays,
    tolerance: ctx.tolerance,
  });
  return { system, user };
}

export interface NormalizedAttendance {
  employeeIdentifier: string | null;
  records: {
    workDate: string;
    punches: {
      time: string;
      direction: "IN" | "OUT" | "UNKNOWN";
      sourcePage: number | null;
      sourceRow: number | null;
      confidence: number;
      note: string | null;
    }[];
    uncertaintyNotes: string | null;
  }[];
  rejected: { workDate: string | null; reason: string }[];
  warnings: string[];
}

/** Parses and validates a model response. Invalid items are dropped and reported, never repaired. */
export function normalizeAiResponse(content: string, ctx: AnalysisContext): NormalizedAttendance {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new AiProviderError("The AI response was not valid JSON.", true, null);
  }
  const parsed = responseSchema.safeParse(json);
  if (!parsed.success)
    throw new AiProviderError("The AI response did not match the expected shape.", true, null);

  const periodPrefix = `${ctx.periodYear}-${String(ctx.periodMonth).padStart(2, "0")}-`;
  const rejected: NormalizedAttendance["rejected"] = [];
  const records: NormalizedAttendance["records"] = [];

  for (const record of parsed.data.records) {
    if (!DATE.test(record.workDate) || !record.workDate.startsWith(periodPrefix)) {
      rejected.push({ workDate: record.workDate, reason: "Date is outside the requested period." });
      continue;
    }
    const punches: NormalizedAttendance["records"][number]["punches"] = [];
    for (const p of record.punches) {
      if (!HHMM.test(p.time)) {
        rejected.push({ workDate: record.workDate, reason: `Time "${p.time}" is not HH:MM.` });
        continue;
      }
      punches.push({
        time: p.time,
        direction: p.direction,
        sourcePage: p.sourcePage ?? null,
        sourceRow: p.sourceRow ?? null,
        confidence: p.confidence,
        note: p.note ?? null,
      });
    }
    records.push({ workDate: record.workDate, punches, uncertaintyNotes: record.uncertaintyNotes ?? null });
  }

  return {
    employeeIdentifier: parsed.data.employeeIdentifier ?? null,
    records,
    rejected,
    warnings: parsed.data.warnings,
  };
}

/** Converts validated model punches into engine punches in the organization zone. Every AI punch is tagged. */
export function aiPunchesToEngine(normalized: NormalizedAttendance, timeZone: string): Punch[] {
  const out: Punch[] = [];
  normalized.records.forEach((record, r) => {
    record.punches.forEach((p, i) => {
      const at = zonedToInstant(record.workDate, p.time, timeZone);
      // Sanity check the instant lands on the claimed day in the organization zone.
      if (dayIn(at, timeZone) !== record.workDate) return;
      out.push({
        id: `ai-${r}-${i}`,
        at,
        sourceRef: `AI page ${p.sourcePage ?? "?"} row ${p.sourceRow ?? "?"}`,
        confidence: p.confidence,
      });
    });
  });
  return out;
}

export interface AnalysisOutcome {
  ok: boolean;
  attempts: number;
  raw: string | null;
  normalized: NormalizedAttendance | null;
  error: string | null;
  finishReason: string | null;
}

/** Calls the provider with bounded retries. Retries only on retryable failures or blank/invalid JSON output. */
export async function analyzeAttendance(args: {
  provider: AttendanceAIProvider;
  context: AnalysisContext;
  image?: ImageInput;
  maxAttempts?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<AnalysisOutcome> {
  const maxAttempts = args.maxAttempts ?? 3;
  const sleep = args.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const prompts = buildPrompts(args.context);
  const input: CompletionInput = { ...prompts, image: args.image };
  let lastError = "Unknown error.";
  let lastRaw: string | null = null;
  let lastFinish: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await args.provider.complete(input);
      lastRaw = result.content;
      lastFinish = result.finishReason;
      if (result.content.trim() === "") {
        lastError = "The AI returned an empty response.";
      } else {
        const normalized = normalizeAiResponse(result.content, args.context);
        return {
          ok: true,
          attempts: attempt,
          raw: result.content,
          normalized,
          error: null,
          finishReason: result.finishReason,
        };
      }
    } catch (error) {
      if (error instanceof AiProviderError) {
        lastError = error.message;
        if (!error.retryable)
          return {
            ok: false,
            attempts: attempt,
            raw: lastRaw,
            normalized: null,
            error: error.message,
            finishReason: lastFinish,
          };
      } else {
        lastError = "Unexpected analysis error.";
      }
    }
    if (attempt < maxAttempts) await sleep((args.backoffMs ?? 1000) * 2 ** (attempt - 1));
  }
  return {
    ok: false,
    attempts: maxAttempts,
    raw: lastRaw,
    normalized: null,
    error: lastError,
    finishReason: lastFinish,
  };
}
