import { describe, expect, it } from "vitest";

import { parseCsv } from "@/modules/attendance/csv-parser";
import { mapColumns, punchesFromCsv } from "@/modules/attendance/csv-punches";

const TZ = "Asia/Beirut"; // UTC+2 in December

describe("mapColumns", () => {
  it("finds date, clock-in and clock-out by header name", () => {
    const r = mapColumns(["Date", "Clock In", "Clock Out"]);
    expect(r).toEqual({ ok: true, map: { date: 0, clockIn: 1, clockOut: 2 } });
  });
  it("refuses a file without a date column instead of guessing", () => {
    expect(mapColumns(["in", "out"]).ok).toBe(false);
  });
  it("refuses an ambiguous file with two clock-in columns", () => {
    expect(mapColumns(["date", "in", "clock in"]).ok).toBe(false);
  });
  it("refuses a file with no time columns", () => {
    expect(mapColumns(["date", "name"]).ok).toBe(false);
  });
});

describe("punchesFromCsv", () => {
  const parse = (text: string) => {
    const parsed = parseCsv(text);
    const mapped = mapColumns(parsed.headers);
    if (!mapped.ok) throw new Error(mapped.message);
    return punchesFromCsv(parsed, mapped.map, TZ);
  };

  it("reads punches as instants in the organization time zone", () => {
    const r = parse("Date,Clock In,Clock Out\n2026-12-10,07:02,19:04\n");
    expect(r.punches.map((p) => p.at.toISOString())).toEqual([
      "2026-12-10T05:02:00.000Z",
      "2026-12-10T17:04:00.000Z",
    ]);
    expect(r.punches[0]!.sourceRef).toBe("row 2");
    expect(r.warnings).toEqual([]);
  });

  it("reads an overnight row as clock-out on the next day, with a warning", () => {
    const r = parse("Date,Clock In,Clock Out\n2026-12-10,19:00,07:00\n");
    expect(r.punches[1]!.at.toISOString()).toBe("2026-12-11T05:00:00.000Z");
    expect(r.warnings[0]).toMatch(/overnight/);
  });

  it("skips a row with a bad date and reports it", () => {
    const r = parse("Date,Clock In\n10/12/2026,07:00\n2026-12-11,08:00\n");
    expect(r.punches).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/Row 2: date/);
  });

  it("does not read an invalid time and does not invent a value", () => {
    const r = parse("Date,Clock In,Clock Out\n2026-12-10,25:00,17:00\n");
    expect(r.punches.map((p) => p.id)).toEqual(["row2-out"]);
    expect(r.warnings.some((w) => w.includes("clock-in"))).toBe(true);
  });

  it("a row with only a clock-in produces only that punch", () => {
    const r = parse("Date,Clock In,Clock Out\n2026-12-10,07:00,\n");
    expect(r.punches.map((p) => p.id)).toEqual(["row2-in"]);
  });
});
