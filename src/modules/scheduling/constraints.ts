import { nextDay } from "./time";

/**
 * Centralized hard-constraint checks. Used to validate manual edits and every
 * solver result, so a bad assignment is reported instead of saved.
 * Hard rules here must match the rules in services/scheduler.
 */

export interface ProposedShift {
  employeeId: string;
  /** "YYYY-MM-DD" work date in the organization's time zone. */
  workDate: string;
  startsAt: Date;
  endsAt: Date;
  paidMinutes: number;
}

export interface EmployeeRules {
  employeeId: string;
  /** Employee is in the schedule's department (eligibility). */
  eligibleForDepartment: boolean;
  maxMonthlyMinutes: number | null;
  minRestMinutes: number;
  maxConsecutiveDays: number;
  /** Days the employee may not work: personal unavailability plus approved leave. */
  blockedDates: ReadonlySet<string>;
  /** Whether the blocked days came from approved leave (for the message). */
  leaveDates?: ReadonlySet<string>;
}

export type ViolationCode =
  | "NOT_ELIGIBLE"
  | "DUPLICATE_DAY"
  | "OVERLAP"
  | "MIN_REST"
  | "UNAVAILABLE"
  | "ON_LEAVE"
  | "MAX_MONTHLY_MINUTES"
  | "MAX_CONSECUTIVE_DAYS";

export interface Violation {
  code: ViolationCode;
  employeeId: string;
  workDate?: string;
  message: string;
}

const MINUTE = 60_000;

/** Checks a full set of shifts (one schedule version) against each employee's rules. */
export function checkAssignments(
  shifts: ProposedShift[],
  rules: ReadonlyMap<string, EmployeeRules>,
): Violation[] {
  const violations: Violation[] = [];
  const byEmployee = new Map<string, ProposedShift[]>();
  for (const shift of shifts) {
    const list = byEmployee.get(shift.employeeId) ?? [];
    list.push(shift);
    byEmployee.set(shift.employeeId, list);
  }

  for (const [employeeId, list] of byEmployee) {
    const rule = rules.get(employeeId);
    if (!rule) {
      violations.push({
        code: "NOT_ELIGIBLE",
        employeeId,
        message: "Employee is not part of this schedule.",
      });
      continue;
    }
    if (!rule.eligibleForDepartment) {
      violations.push({
        code: "NOT_ELIGIBLE",
        employeeId,
        message: "Employee does not belong to this department.",
      });
    }

    const sorted = [...list].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const days = new Set<string>();
    for (const shift of sorted) {
      if (days.has(shift.workDate)) {
        violations.push({
          code: "DUPLICATE_DAY",
          employeeId,
          workDate: shift.workDate,
          message: `Two shifts on ${shift.workDate}.`,
        });
      }
      days.add(shift.workDate);
      if (rule.blockedDates.has(shift.workDate)) {
        const onLeave = rule.leaveDates?.has(shift.workDate);
        violations.push({
          code: onLeave ? "ON_LEAVE" : "UNAVAILABLE",
          employeeId,
          workDate: shift.workDate,
          message: onLeave ? `Approved leave on ${shift.workDate}.` : `Unavailable on ${shift.workDate}.`,
        });
      }
    }

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const next = sorted[i]!;
      if (next.startsAt.getTime() < prev.endsAt.getTime()) {
        violations.push({
          code: "OVERLAP",
          employeeId,
          workDate: next.workDate,
          message: `Shifts overlap on ${next.workDate}.`,
        });
        continue;
      }
      const restMinutes = (next.startsAt.getTime() - prev.endsAt.getTime()) / MINUTE;
      if (restMinutes < rule.minRestMinutes) {
        violations.push({
          code: "MIN_REST",
          employeeId,
          workDate: next.workDate,
          message: `Only ${Math.floor(restMinutes / 60)}h rest before ${next.workDate}; ${Math.round(rule.minRestMinutes / 60)}h required.`,
        });
      }
    }

    // Longest run of consecutive working days.
    let run = 0;
    let previousDay: string | null = null;
    let longest = 0;
    for (const day of [...days].sort()) {
      run = previousDay && nextDay(previousDay) === day ? run + 1 : 1;
      longest = Math.max(longest, run);
      previousDay = day;
    }
    if (longest > rule.maxConsecutiveDays) {
      violations.push({
        code: "MAX_CONSECUTIVE_DAYS",
        employeeId,
        message: `${longest} days in a row; the limit is ${rule.maxConsecutiveDays}.`,
      });
    }

    const monthlyMinutes = list.reduce((sum, shift) => sum + shift.paidMinutes, 0);
    if (rule.maxMonthlyMinutes !== null && monthlyMinutes > rule.maxMonthlyMinutes) {
      violations.push({
        code: "MAX_MONTHLY_MINUTES",
        employeeId,
        message: `${Math.round(monthlyMinutes / 60)}h scheduled; the limit is ${Math.round(rule.maxMonthlyMinutes / 60)}h.`,
      });
    }
  }
  return violations;
}

export interface RequirementRow {
  workDate: string;
  shiftTemplateId: string;
  minHeadcount: number;
  maxHeadcount: number | null;
}

export interface CoverageRow extends RequirementRow {
  assigned: number;
  shortage: number;
  overstaffing: number;
}

/** Compares assignments with staffing requirements, per day and template. */
export function computeCoverage(
  requirements: RequirementRow[],
  assigned: { workDate: string; shiftTemplateId: string }[],
): CoverageRow[] {
  const counts = new Map<string, number>();
  for (const a of assigned) {
    const key = `${a.workDate}|${a.shiftTemplateId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return requirements.map((r) => {
    const count = counts.get(`${r.workDate}|${r.shiftTemplateId}`) ?? 0;
    return {
      ...r,
      assigned: count,
      shortage: Math.max(0, r.minHeadcount - count),
      overstaffing: r.maxHeadcount === null ? 0 : Math.max(0, count - r.maxHeadcount),
    };
  });
}
