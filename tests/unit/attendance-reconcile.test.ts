import { describe, expect, it } from "vitest";

import { reconcile, type Punch, type ScheduledShift } from "@/modules/attendance/reconcile";

const TZ = "Asia/Beirut"; // UTC+2 in December
const DAY = "2026-12-10";
const NEXT = "2026-12-11";

// Beirut wall-clock helpers for readable fixtures.
const at = (iso: string) => new Date(iso);
const shift = (id: string, startsAt: string, endsAt: string, workDate = DAY): ScheduledShift => ({
  assignmentId: id,
  scheduleId: "sched-1",
  scheduleVersion: 1,
  workDate,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
});
const punch = (id: string, when: string): Punch => ({
  id,
  at: at(when),
  sourceRef: `row-${id}`,
  confidence: 0.95,
});

const DAY_SHIFT = shift("a1", "2026-12-10T05:00:00Z", "2026-12-10T17:00:00Z"); // 07:00–19:00 Beirut
const NIGHT_SHIFT = shift("n1", "2026-12-10T17:00:00Z", "2026-12-11T05:00:00Z", DAY); // 19:00–07:00 Beirut, crosses midnight
const DAYS = [DAY, NEXT];

function run(
  shifts: ScheduledShift[],
  punches: Punch[],
  opts: { leave?: { startDate: string; endDate: string }[]; days?: string[] } = {},
) {
  return reconcile({
    scheduleDays: opts.days ?? DAYS,
    shifts,
    punches,
    leave: opts.leave ?? [],
    timeZone: TZ,
  });
}
const codes = (r: ReturnType<typeof run>) => r.findings.map((f) => f.code);

describe("reconcile: spec examples", () => {
  it("07:00–19:00 scheduled, 07:02–19:04 actual is within tolerance", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T05:02:00Z"), punch("p2", "2026-12-10T17:04:00Z")]);
    expect(r.shifts[0]!.lateMinutes).toBe(0);
    expect(r.shifts[0]!.earlyDepartureMinutes).toBe(0);
    expect(codes(r)).toEqual(["MATCHED"]);
    expect(r.validation.ok).toBe(true);
  });

  it("overnight 19:00–07:00 scheduled, 18:56–07:03 actual associates with the same shift", () => {
    const r = run([NIGHT_SHIFT], [punch("p1", "2026-12-10T16:56:00Z"), punch("p2", "2026-12-11T05:03:00Z")]);
    expect(r.shifts).toHaveLength(1);
    expect(r.shifts[0]!.clockIn!.punchId).toBe("p1");
    expect(r.shifts[0]!.clockOut!.punchId).toBe("p2");
    expect(r.unmatchedPunchIds).toEqual([]);
    expect(codes(r)).toEqual(["MATCHED"]);
  });

  it("scheduled OFF with attendance is a distinct finding", () => {
    const r = run(
      [DAY_SHIFT],
      [
        punch("p1", "2026-12-10T05:00:00Z"),
        punch("p2", "2026-12-10T17:00:00Z"),
        punch("p3", "2026-12-11T09:00:00Z"),
      ],
    );
    expect(r.scheduledOffDays).toEqual([NEXT]);
    const off = r.findings.find((f) => f.code === "SCHEDULED_OFF_ATTENDANCE");
    expect(off?.punchIds).toEqual(["p3"]);
    expect(off?.needsReview).toBe(true);
  });

  it("scheduled shift with no attendance is MISSING_ATTENDANCE and not an absence", () => {
    const r = run([DAY_SHIFT], []);
    expect(codes(r)).toEqual(["MISSING_ATTENDANCE"]);
    expect(r.findings[0]!.needsReview).toBe(true);
  });

  it("approved leave turns a missing shift into COVERED_BY_LEAVE", () => {
    const r = run([DAY_SHIFT], [], { leave: [{ startDate: DAY, endDate: DAY }] });
    expect(codes(r)).toEqual(["COVERED_BY_LEAVE"]);
    expect(r.findings[0]!.needsReview).toBe(false);
  });
});

describe("reconcile: deviations and classification", () => {
  it("late arrival beyond grace is measured in minutes", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T05:20:00Z"), punch("p2", "2026-12-10T17:00:00Z")]);
    expect(r.shifts[0]!.lateMinutes).toBe(20);
    expect(codes(r)).toContain("LATE_ARRIVAL");
  });

  it("early departure beyond grace is flagged", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T05:00:00Z"), punch("p2", "2026-12-10T16:30:00Z")]);
    expect(r.shifts[0]!.earlyDepartureMinutes).toBe(30);
    expect(codes(r)).toContain("EARLY_DEPARTURE");
  });

  it("overtime above threshold needs review", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T05:00:00Z"), punch("p2", "2026-12-10T17:30:00Z")]);
    expect(r.shifts[0]!.overtimeMinutes).toBe(30);
    const ot = r.findings.find((f) => f.code === "OVERTIME");
    expect(ot?.needsReview).toBe(true);
  });

  it("a lone punch before the midpoint is clock-in only; clock-out is not assumed", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T05:00:00Z")]);
    expect(r.shifts[0]!.clockIn?.punchId).toBe("p1");
    expect(r.shifts[0]!.clockOut).toBeNull();
    expect(codes(r)).toEqual(["MISSING_CLOCK_OUT"]);
  });

  it("a lone punch after the midpoint is clock-out only", () => {
    const r = run([DAY_SHIFT], [punch("p1", "2026-12-10T17:00:00Z")]);
    expect(codes(r)).toEqual(["MISSING_CLOCK_IN"]);
  });

  it("punches within the duplicate window collapse into one event", () => {
    const r = run(
      [DAY_SHIFT],
      [
        punch("p1", "2026-12-10T05:00:00Z"),
        punch("p1b", "2026-12-10T05:01:00Z"),
        punch("p2", "2026-12-10T17:00:00Z"),
      ],
    );
    expect(r.duplicatePunchIds).toEqual(["p1b"]);
    expect(codes(r)).toContain("DUPLICATE_PUNCH");
    expect(r.validation.ok).toBe(true);
  });

  it("a punch far from every shift is UNMATCHED", () => {
    const r = run(
      [DAY_SHIFT],
      [
        punch("p1", "2026-12-10T05:00:00Z"),
        punch("p2", "2026-12-10T17:00:00Z"),
        punch("x", "2026-12-12T12:00:00Z"),
      ],
    );
    expect(r.unmatchedPunchIds).toEqual(["x"]);
    expect(r.validation.ok).toBe(true);
  });

  it("day assignment uses the organization zone, so a 23:30 Beirut punch stays on its local day", () => {
    // 23:30 Beirut on 10 Dec is 21:30Z on 10 Dec; the UTC day would also be 10 Dec, so use 00:30 Beirut 11 Dec (22:30Z on 10 Dec).
    const r = run([], [punch("late", "2026-12-10T22:30:00Z")]);
    const f = r.findings.find((x) => x.punchIds.includes("late"));
    expect(f?.workDate).toBe(NEXT);
  });

  it("two shifts close together: each punch goes to its nearest shift", () => {
    const morning = shift("m", "2026-12-10T05:00:00Z", "2026-12-10T09:00:00Z");
    const afternoon = shift("af", "2026-12-10T12:00:00Z", "2026-12-10T16:00:00Z");
    const r = run(
      [morning, afternoon],
      [
        punch("p1", "2026-12-10T05:00:00Z"),
        punch("p2", "2026-12-10T09:00:00Z"),
        punch("p3", "2026-12-10T12:00:00Z"),
        punch("p4", "2026-12-10T16:00:00Z"),
      ],
    );
    expect(r.shifts.find((s) => s.assignmentId === "m")!.clockOut!.punchId).toBe("p2");
    expect(r.shifts.find((s) => s.assignmentId === "af")!.clockIn!.punchId).toBe("p3");
    expect(r.validation.ok).toBe(true);
  });

  it("snapshot fields preserve the schedule version used", () => {
    const r = run(
      [{ ...DAY_SHIFT, scheduleVersion: 3 }],
      [punch("p1", "2026-12-10T05:00:00Z"), punch("p2", "2026-12-10T17:00:00Z")],
    );
    expect(r.shifts[0]!.scheduleVersion).toBe(3);
    expect(r.shifts[0]!.scheduleId).toBe("sched-1");
  });
});
