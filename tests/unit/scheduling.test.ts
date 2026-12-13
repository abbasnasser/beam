import { describe, expect, it } from "vitest";

import {
  checkAssignments,
  computeCoverage,
  type EmployeeRules,
  type ProposedShift,
} from "@/modules/scheduling/constraints";
import {
  daysInMonth,
  monthDays,
  nextDay,
  shiftTiming,
  weekdayOf,
  zonedToInstant,
} from "@/modules/scheduling/time";

const day = {
  name: "Day",
  startTime: "08:00",
  endTime: "16:00",
  breakMinutes: 30,
  paidBreakMinutes: 0,
};
const night = { ...day, startTime: "22:00", endTime: "06:00" };

const rule = (overrides: Partial<EmployeeRules> = {}): EmployeeRules => ({
  employeeId: "e1",
  eligibleForDepartment: true,
  maxMonthlyMinutes: null,
  minRestMinutes: 11 * 60,
  maxConsecutiveDays: 6,
  blockedDates: new Set(),
  ...overrides,
});

const shiftOf = (workDate: string, template: typeof day, employeeId = "e1", tz = "UTC"): ProposedShift => {
  const t = shiftTiming(template, workDate, tz);
  return { employeeId, workDate, startsAt: t.startsAt, endsAt: t.endsAt, paidMinutes: t.paidMinutes };
};

describe("calendar and time", () => {
  it("knows month lengths including leap years", () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(monthDays(2026, 12)).toHaveLength(31);
    expect(weekdayOf("2026-12-13")).toBe(0); // Sunday
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
  });

  it("an overnight shift ends on the next calendar day", () => {
    const t = shiftTiming(night, "2026-12-13", "UTC");
    expect(t.crossesMidnight).toBe(true);
    expect(t.endsAt.toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(t.spanMinutes).toBe(8 * 60);
  });

  it("paid minutes subtract the unpaid break and add paid break time", () => {
    expect(shiftTiming(day, "2026-12-13", "UTC").paidMinutes).toBe(7.5 * 60);
    expect(shiftTiming({ ...day, paidBreakMinutes: 15 }, "2026-12-13", "UTC").paidMinutes).toBe(
      7.5 * 60 + 15,
    );
  });

  it("converts local wall-clock time using the organization time zone", () => {
    // Beirut is UTC+2 in December: 08:00 local is 06:00 UTC.
    expect(zonedToInstant("2026-12-13", "08:00", "Asia/Beirut").toISOString()).toBe(
      "2026-12-13T06:00:00.000Z",
    );
    // New York is UTC-5 in December.
    expect(zonedToInstant("2026-12-13", "08:00", "America/New_York").toISOString()).toBe(
      "2026-12-13T13:00:00.000Z",
    );
  });
});

describe("hard constraints", () => {
  it("accepts a valid roster", () => {
    const shifts = [shiftOf("2026-12-01", day), shiftOf("2026-12-03", day)];
    expect(checkAssignments(shifts, new Map([["e1", rule()]]))).toEqual([]);
  });

  it("rejects two shifts on the same day", () => {
    const shifts = [shiftOf("2026-12-01", day), shiftOf("2026-12-01", night)];
    const codes = checkAssignments(shifts, new Map([["e1", rule()]])).map((v) => v.code);
    expect(codes).toContain("DUPLICATE_DAY");
  });

  it("detects overlapping overnight and day shifts", () => {
    // Night 22:00-06:00 next day, then a day shift the next morning at 08:00: 2h rest, below the minimum.
    const shifts = [shiftOf("2026-12-01", night), shiftOf("2026-12-02", day)];
    const codes = checkAssignments(shifts, new Map([["e1", rule()]])).map((v) => v.code);
    expect(codes).toContain("MIN_REST");
    expect(codes).not.toContain("OVERLAP");
  });

  it("reports true overlaps", () => {
    const a = { ...shiftOf("2026-12-01", day) };
    const b = { ...shiftOf("2026-12-02", day), startsAt: new Date(a.endsAt.getTime() - 60_000) };
    const codes = checkAssignments([a, b], new Map([["e1", rule()]])).map((v) => v.code);
    expect(codes).toContain("OVERLAP");
  });

  it("blocks unavailable and leave days, and says which", () => {
    const leave = new Set(["2026-12-05"]);
    const unavailable = new Set(["2026-12-06"]);
    const r = rule({ blockedDates: new Set([...leave, ...unavailable]), leaveDates: leave });
    const violations = checkAssignments(
      [shiftOf("2026-12-05", day), shiftOf("2026-12-06", day)],
      new Map([["e1", r]]),
    );
    expect(violations.map((v) => v.code).sort()).toEqual(["ON_LEAVE", "UNAVAILABLE"]);
  });

  it("enforces the monthly maximum and the consecutive-day limit", () => {
    const shifts = Array.from({ length: 7 }, (_, i) =>
      shiftOf(`2026-12-${String(i + 1).padStart(2, "0")}`, day),
    );
    const codes = checkAssignments(shifts, new Map([["e1", rule({ maxMonthlyMinutes: 20 * 60 })]])).map(
      (v) => v.code,
    );
    expect(codes).toContain("MAX_CONSECUTIVE_DAYS");
    expect(codes).toContain("MAX_MONTHLY_MINUTES");
  });

  it("rejects an employee outside the department", () => {
    const shifts = [shiftOf("2026-12-01", day)];
    const codes = checkAssignments(shifts, new Map([["e1", rule({ eligibleForDepartment: false })]])).map(
      (v) => v.code,
    );
    expect(codes).toContain("NOT_ELIGIBLE");
  });
});

describe("coverage", () => {
  it("counts shortage and overstaffing per day and template", () => {
    const rows = computeCoverage(
      [
        { workDate: "2026-12-01", shiftTemplateId: "t", minHeadcount: 3, maxHeadcount: 4 },
        { workDate: "2026-12-02", shiftTemplateId: "t", minHeadcount: 1, maxHeadcount: 1 },
      ],
      [
        ...[1, 2].map(() => ({ workDate: "2026-12-01", shiftTemplateId: "t" })),
        ...[1, 2, 3].map(() => ({ workDate: "2026-12-02", shiftTemplateId: "t" })),
      ],
    );
    expect(rows[0]).toMatchObject({ assigned: 2, shortage: 1, overstaffing: 0 });
    expect(rows[1]).toMatchObject({ assigned: 3, shortage: 0, overstaffing: 2 });
  });
});
