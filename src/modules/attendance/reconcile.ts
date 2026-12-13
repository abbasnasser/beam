/**
 * Deterministic schedule reconciliation. Pure functions, no I/O.
 *
 * Inputs are the published schedule for one employee and one period, and the
 * attendance punches for the same employee and period. The output classifies each
 * shift and each punch. An AI extraction can propose punches, but this module decides
 * the arithmetic and the classification; the caller must not trust AI-supplied times.
 *
 * Absence is never inferred from a missing record alone: a shift with no punches is
 * reported as MISSING_ATTENDANCE and flagged for review, unless approved leave covers it.
 */

export interface ScheduledShift {
  assignmentId: string;
  scheduleId: string;
  scheduleVersion: number;
  workDate: string; // YYYY-MM-DD, the schedule's own day
  startsAt: Date;
  endsAt: Date;
}

export interface Punch {
  id: string;
  at: Date;
  sourceRef: string; // where in the attendance document this punch came from
  confidence: number; // 0..1, from extraction
}

export interface LeaveRange {
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
}

export interface ReconcileConfig {
  graceMinutes: number; // late/early tolerance
  overtimeThresholdMinutes: number;
  duplicateWindowMinutes: number; // punches this close together are one event
  matchBeforeMinutes: number; // how early a punch can be and still match a shift
  matchAfterMinutes: number; // how late a punch can be and still match a shift
}

export const DEFAULT_CONFIG: ReconcileConfig = {
  graceMinutes: 5,
  overtimeThresholdMinutes: 10,
  duplicateWindowMinutes: 3,
  matchBeforeMinutes: 180,
  matchAfterMinutes: 180,
};

export type FindingCode =
  | "MATCHED"
  | "LATE_ARRIVAL"
  | "EARLY_DEPARTURE"
  | "EARLY_ARRIVAL"
  | "LATE_DEPARTURE"
  | "OVERTIME"
  | "MISSING_CLOCK_IN"
  | "MISSING_CLOCK_OUT"
  | "MISSING_ATTENDANCE"
  | "COVERED_BY_LEAVE"
  | "DUPLICATE_PUNCH"
  | "UNSCHEDULED_ATTENDANCE"
  | "SCHEDULED_OFF_ATTENDANCE"
  | "UNMATCHED_PUNCH";

export interface Finding {
  code: FindingCode;
  workDate: string;
  assignmentId: string | null;
  punchIds: string[];
  minutes: number | null;
  needsReview: boolean;
  explanation: string;
}

export interface ShiftComparison {
  assignmentId: string;
  scheduleId: string;
  scheduleVersion: number;
  workDate: string;
  scheduledStart: string; // ISO
  scheduledEnd: string; // ISO
  clockIn: { punchId: string; at: string; sourceRef: string } | null;
  clockOut: { punchId: string; at: string; sourceRef: string } | null;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  overtimeMinutes: number;
  findings: Finding[];
}

export interface ReconciliationResult {
  shifts: ShiftComparison[];
  findings: Finding[]; // every finding, including those on shifts
  duplicatePunchIds: string[];
  unmatchedPunchIds: string[];
  scheduledOffDays: string[];
  summary: { shifts: number; matched: number; needsReview: number; unmatchedPunches: number };
  validation: { ok: boolean; problems: string[] };
}

const MINUTE = 60_000;
const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / MINUTE);

/** Distance in minutes from a point to an interval (0 when inside). */
function distanceToShift(at: Date, shift: ScheduledShift) {
  if (at < shift.startsAt) return minutesBetween(at, shift.startsAt);
  if (at > shift.endsAt) return minutesBetween(shift.endsAt, at);
  return 0;
}

export function reconcile(args: {
  scheduleDays: string[]; // every calendar day in the period
  shifts: ScheduledShift[];
  punches: Punch[];
  leave: LeaveRange[];
  /** IANA zone of the organization; punches are assigned to calendar days in this zone. */
  timeZone: string;
  config?: Partial<ReconcileConfig>;
}): ReconciliationResult {
  const config: ReconcileConfig = { ...DEFAULT_CONFIG, ...args.config };
  const dayOf = (at: Date) => dayIn(at, args.timeZone);
  const sorted = [...args.punches].sort((a, b) => a.at.getTime() - b.at.getTime());
  const shifts = [...args.shifts].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const findings: Finding[] = [];
  const duplicatePunchIds: string[] = [];
  const unmatchedPunchIds: string[] = [];
  const unmatchedReason = new Map<string, string>();

  // 1. Assign each punch to the nearest shift whose match window contains it.
  const byShift = new Map<string, Punch[]>();
  for (const punch of sorted) {
    const candidates = shifts
      .map((shift) => {
        const before = minutesBetween(punch.at, shift.startsAt);
        const after = minutesBetween(shift.endsAt, punch.at);
        const inWindow = before <= config.matchBeforeMinutes && after <= config.matchAfterMinutes;
        return { shift, inWindow, distance: distanceToShift(punch.at, shift) };
      })
      .filter((c) => c.inWindow)
      .sort((a, b) => a.distance - b.distance);

    const best = candidates[0];
    const tied = candidates.length > 1 && candidates[1]!.distance === best?.distance;
    if (!best || tied) {
      unmatchedPunchIds.push(punch.id);
      unmatchedReason.set(
        punch.id,
        tied
          ? "Punch is equally close to two shifts; needs manual assignment."
          : "Punch is not within the match window of any published shift.",
      );
      continue;
    }
    const list = byShift.get(best.shift.assignmentId) ?? [];
    list.push(punch);
    byShift.set(best.shift.assignmentId, list);
  }

  // 2. Build a comparison per shift.
  const comparisons: ShiftComparison[] = [];
  for (const shift of shifts) {
    const punches = byShift.get(shift.assignmentId) ?? [];
    const distinct: Punch[] = [];
    for (const p of punches) {
      const last = distinct[distinct.length - 1];
      if (last && minutesBetween(last.at, p.at) <= config.duplicateWindowMinutes) {
        duplicatePunchIds.push(p.id);
        findings.push({
          code: "DUPLICATE_PUNCH",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [last.id, p.id],
          minutes: minutesBetween(last.at, p.at),
          needsReview: false,
          explanation: "Two punches within the duplicate window were treated as one event.",
        });
      } else {
        distinct.push(p);
      }
    }

    const shiftFindings: Finding[] = [];
    const mid = new Date((shift.startsAt.getTime() + shift.endsAt.getTime()) / 2);
    let clockIn: Punch | null = null;
    let clockOut: Punch | null = null;
    if (distinct.length >= 2) {
      clockIn = distinct[0]!;
      clockOut = distinct[distinct.length - 1]!;
    } else if (distinct.length === 1) {
      const only = distinct[0]!;
      if (only.at < mid) {
        clockIn = only;
        shiftFindings.push({
          code: "MISSING_CLOCK_OUT",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [only.id],
          minutes: null,
          needsReview: true,
          explanation: "Only one punch, before the shift midpoint. Clock-out is missing; not assumed.",
        });
      } else {
        clockOut = only;
        shiftFindings.push({
          code: "MISSING_CLOCK_IN",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [only.id],
          minutes: null,
          needsReview: true,
          explanation: "Only one punch, after the shift midpoint. Clock-in is missing; not assumed.",
        });
      }
    }

    let lateMinutes = 0;
    let earlyDepartureMinutes = 0;
    let overtimeMinutes = 0;
    if (clockIn && clockOut) {
      const inDelta = minutesBetween(shift.startsAt, clockIn.at); // positive = late
      const outDelta = minutesBetween(shift.endsAt, clockOut.at); // negative = early
      if (inDelta > config.graceMinutes) {
        lateMinutes = inDelta;
        shiftFindings.push({
          code: "LATE_ARRIVAL",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockIn.id],
          minutes: inDelta,
          needsReview: false,
          explanation: `Clocked in ${inDelta} min after the scheduled start.`,
        });
      } else if (inDelta < -config.graceMinutes) {
        shiftFindings.push({
          code: "EARLY_ARRIVAL",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockIn.id],
          minutes: -inDelta,
          needsReview: false,
          explanation: `Clocked in ${-inDelta} min before the scheduled start.`,
        });
      }
      if (outDelta < -config.graceMinutes) {
        earlyDepartureMinutes = -outDelta;
        shiftFindings.push({
          code: "EARLY_DEPARTURE",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockOut.id],
          minutes: -outDelta,
          needsReview: false,
          explanation: `Clocked out ${-outDelta} min before the scheduled end.`,
        });
      } else if (outDelta > config.graceMinutes) {
        shiftFindings.push({
          code: "LATE_DEPARTURE",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockOut.id],
          minutes: outDelta,
          needsReview: false,
          explanation: `Clocked out ${outDelta} min after the scheduled end.`,
        });
      }
      if (outDelta > config.overtimeThresholdMinutes) {
        overtimeMinutes = outDelta;
        shiftFindings.push({
          code: "OVERTIME",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockOut.id],
          minutes: outDelta,
          needsReview: true,
          explanation: `${outDelta} min beyond the scheduled end. Overtime needs approval.`,
        });
      }
      if (shiftFindings.length === 0) {
        shiftFindings.push({
          code: "MATCHED",
          workDate: shift.workDate,
          assignmentId: shift.assignmentId,
          punchIds: [clockIn.id, clockOut.id],
          minutes: null,
          needsReview: false,
          explanation: "Attendance matches the schedule within tolerance.",
        });
      }
    }

    if (distinct.length === 0) {
      const covered = args.leave.some((l) => shift.workDate >= l.startDate && shift.workDate <= l.endDate);
      shiftFindings.push(
        covered
          ? {
              code: "COVERED_BY_LEAVE",
              workDate: shift.workDate,
              assignmentId: shift.assignmentId,
              punchIds: [],
              minutes: null,
              needsReview: false,
              explanation: "No attendance, but approved leave covers this day.",
            }
          : {
              code: "MISSING_ATTENDANCE",
              workDate: shift.workDate,
              assignmentId: shift.assignmentId,
              punchIds: [],
              minutes: null,
              needsReview: true,
              explanation:
                "Scheduled shift with no attendance found. Not classified as absence; check leave, missing documents and other records.",
            },
      );
    }

    findings.push(...shiftFindings);
    comparisons.push({
      assignmentId: shift.assignmentId,
      scheduleId: shift.scheduleId,
      scheduleVersion: shift.scheduleVersion,
      workDate: shift.workDate,
      scheduledStart: shift.startsAt.toISOString(),
      scheduledEnd: shift.endsAt.toISOString(),
      clockIn: clockIn
        ? { punchId: clockIn.id, at: clockIn.at.toISOString(), sourceRef: clockIn.sourceRef }
        : null,
      clockOut: clockOut
        ? { punchId: clockOut.id, at: clockOut.at.toISOString(), sourceRef: clockOut.sourceRef }
        : null,
      lateMinutes,
      earlyDepartureMinutes,
      overtimeMinutes,
      findings: shiftFindings,
    });
  }

  // 3. Days with no published shift: attendance on those days is either a scheduled OFF conflict or unscheduled.
  const shiftDays = new Set(shifts.map((s) => s.workDate));
  const scheduledOffDays = args.scheduleDays.filter((d) => !shiftDays.has(d));
  const assignedPunchIds = new Set([...byShift.values()].flat().map((p) => p.id));
  const dupSetEarly = new Set(duplicatePunchIds);
  for (const punch of sorted) {
    if (assignedPunchIds.has(punch.id) && !dupSetEarly.has(punch.id)) continue; // matched
    if (dupSetEarly.has(punch.id)) continue; // already reported as a duplicate
    const day = dayOf(punch.at);
    if (scheduledOffDays.includes(day)) {
      findings.push({
        code: "SCHEDULED_OFF_ATTENDANCE",
        workDate: day,
        assignmentId: null,
        punchIds: [punch.id],
        minutes: null,
        needsReview: true,
        explanation: "Attendance on a day the published schedule marks as OFF.",
      });
    } else if (shiftDays.has(day)) {
      findings.push({
        code: "UNMATCHED_PUNCH",
        workDate: day,
        assignmentId: null,
        punchIds: [punch.id],
        minutes: null,
        needsReview: true,
        explanation: unmatchedReason.get(punch.id) ?? "Punch could not be matched to a shift.",
      });
    } else {
      findings.push({
        code: "UNSCHEDULED_ATTENDANCE",
        workDate: day,
        assignmentId: null,
        punchIds: [punch.id],
        minutes: null,
        needsReview: true,
        explanation: "Attendance outside the published schedule period.",
      });
    }
  }

  // 4. Validation: every punch accounted for once, and no negative durations.
  const problems: string[] = [];
  const dupSet = new Set(duplicatePunchIds);
  const distinctAssigned = [...assignedPunchIds].filter((id) => !dupSet.has(id));
  const accounted = [...distinctAssigned, ...duplicatePunchIds, ...unmatchedPunchIds];
  const unique = new Set(accounted);
  if (unique.size !== accounted.length) problems.push("A punch was counted in more than one bucket.");
  if (unique.size !== sorted.length) problems.push("Some punches were not classified.");
  for (const c of comparisons) {
    if (c.clockIn && c.clockOut && new Date(c.clockOut.at) < new Date(c.clockIn.at))
      problems.push(`Clock-out before clock-in on ${c.workDate}.`);
    if (c.lateMinutes < 0 || c.earlyDepartureMinutes < 0 || c.overtimeMinutes < 0)
      problems.push(`Negative minutes on ${c.workDate}.`);
  }

  const needsReview = findings.filter((f) => f.needsReview).length;
  return {
    shifts: comparisons,
    findings,
    duplicatePunchIds,
    unmatchedPunchIds,
    scheduledOffDays,
    summary: {
      shifts: shifts.length,
      matched: comparisons.filter((c) => c.findings.some((f) => f.code === "MATCHED")).length,
      needsReview,
      unmatchedPunches: unmatchedPunchIds.length,
    },
    validation: { ok: problems.length === 0, problems },
  };
}

/** Calendar day (YYYY-MM-DD) of an instant in the given IANA zone. */
export function dayIn(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}
