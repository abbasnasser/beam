import "server-only";

import { getServerEnv } from "@/config/env";
import { AppError } from "@/lib/errors/app-error";

/**
 * Thin client for the internal solver. The solver is deterministic and never
 * approves anything; it only returns a proposal. Every proposal is checked
 * again by the constraint engine before it is saved.
 */

export interface SolverProblem {
  year: number;
  month: number;
  days: { date: string; weekday: number }[];
  templates: {
    id: string;
    shiftType: string;
    startMinute: number;
    endMinute: number;
    spanMinutes: number;
    paidMinutes: number;
  }[];
  employees: {
    id: string;
    eligible: boolean;
    jobTypeId: string | null;
    blockedDays: string[];
    minRestMinutes: number;
    maxConsecutiveDays: number | null;
    maxMonthlyMinutes: number | null;
    preferredWeekdays: number[];
  }[];
  requirements: {
    date: string;
    templateId: string;
    min: number;
    max: number | null;
    jobTypeId: string | null;
  }[];
  locked: { employeeId: string; date: string; templateId: string }[];
  weights?: Record<string, number>;
  timeLimitSeconds?: number;
}

export interface SolverResult {
  status: string;
  durationMs: number;
  objective: number | null;
  assignments: { employeeId: string; date: string; templateId: string }[];
  shortages: {
    date: string;
    templateId: string;
    jobTypeId: string | null;
    required: number;
    short: number;
  }[];
  unassignedEmployeeIds: string[];
  stats: Record<string, unknown>;
  message: string | null;
}

export type SolverFetch = (url: string, init: RequestInit) => Promise<Response>;

export async function solveRoster(
  problem: SolverProblem,
  fetchImpl: SolverFetch = fetch,
): Promise<SolverResult> {
  const env = getServerEnv();
  if (!env.SCHEDULER_TOKEN) {
    throw new AppError("INTERNAL_ERROR", "Schedule generation is not configured. Set SCHEDULER_TOKEN.");
  }
  let response: Response;
  try {
    response = await fetchImpl(`${env.SCHEDULER_URL.replace(/\/$/, "")}/v1/solve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Scheduler-Token": env.SCHEDULER_TOKEN },
      body: JSON.stringify(problem),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new AppError(
      "INTERNAL_ERROR",
      "The scheduling service is not reachable. Start services/scheduler and try again.",
    );
  }
  if (!response.ok) {
    throw new AppError("INTERNAL_ERROR", `The scheduling service rejected the request (${response.status}).`);
  }
  return (await response.json()) as SolverResult;
}
