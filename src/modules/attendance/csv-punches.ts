/**
 * Turns a parsed attendance CSV into punches, deterministically. No AI is involved.
 * Columns are matched by header name only. If required columns are missing or
 * ambiguous, the import is refused rather than guessed.
 */
import { zonedToInstant } from "@/modules/scheduling/time";

import type { CsvParseResult } from "./csv-parser";
import type { Punch } from "./reconcile";

export interface ColumnMap {
  date: number;
  clockIn: number | null;
  clockOut: number | null;
}

export type ColumnMapResult = { ok: true; map: ColumnMap } | { ok: false; message: string };

const DATE_HEADERS = ["date", "work date", "workdate", "day"];
const IN_HEADERS = ["clock in", "clock-in", "clock_in", "clockin", "in", "check in", "check-in", "entry"];
const OUT_HEADERS = [
  "clock out",
  "clock-out",
  "clock_out",
  "clockout",
  "out",
  "check out",
  "check-out",
  "exit",
];

function findColumn(headers: string[], names: string[]): number[] {
  return headers.flatMap((h, i) => (names.includes(h.trim().toLowerCase()) ? [i] : []));
}

export function mapColumns(headers: string[]): ColumnMapResult {
  const dates = findColumn(headers, DATE_HEADERS);
  const ins = findColumn(headers, IN_HEADERS);
  const outs = findColumn(headers, OUT_HEADERS);
  if (dates.length !== 1)
    return { ok: false, message: "Exactly one date column is required (Date or Work date)." };
  if (ins.length > 1 || outs.length > 1)
    return { ok: false, message: "More than one clock-in or clock-out column; the file is ambiguous." };
  if (ins.length === 0 && outs.length === 0)
    return { ok: false, message: "No clock-in or clock-out column was found." };
  return { ok: true, map: { date: dates[0]!, clockIn: ins[0] ?? null, clockOut: outs[0] ?? null } };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface PunchExtraction {
  punches: Punch[];
  warnings: string[];
  rowsRead: number;
}

/**
 * Converts parsed rows to punches in the organization zone. A clock-out earlier than
 * its clock-in is read as the next calendar day (an overnight shift) and is reported
 * as a warning so a reviewer can confirm it.
 */
export function punchesFromCsv(parsed: CsvParseResult, map: ColumnMap, timeZone: string): PunchExtraction {
  const punches: Punch[] = [];
  const warnings: string[] = [];
  for (const row of parsed.rows) {
    const date = row.cells[map.date] ?? "";
    if (!DATE_RE.test(date)) {
      warnings.push(`Row ${row.rowNumber}: date "${date}" is not YYYY-MM-DD; row skipped.`);
      continue;
    }
    const inText = map.clockIn === null ? "" : (row.cells[map.clockIn] ?? "");
    const outText = map.clockOut === null ? "" : (row.cells[map.clockOut] ?? "");
    const inValid = inText !== "" && TIME_RE.test(inText);
    const outValid = outText !== "" && TIME_RE.test(outText);
    if (inText !== "" && !inValid)
      warnings.push(`Row ${row.rowNumber}: clock-in "${inText}" is not HH:MM; not read.`);
    if (outText !== "" && !outValid)
      warnings.push(`Row ${row.rowNumber}: clock-out "${outText}" is not HH:MM; not read.`);

    const inAt = inValid ? zonedToInstant(date, inText, timeZone) : null;
    let outAt: Date | null = null;
    if (outValid) {
      outAt = zonedToInstant(date, outText, timeZone);
      if (inAt && outAt <= inAt) {
        outAt = zonedToInstant(addDays(date, 1), outText, timeZone);
        warnings.push(
          `Row ${row.rowNumber}: clock-out is not after clock-in; read as the next day (overnight). Please confirm.`,
        );
      }
    }
    if (inAt)
      punches.push({
        id: `row${row.rowNumber}-in`,
        at: inAt,
        sourceRef: `row ${row.rowNumber}`,
        confidence: 1,
      });
    if (outAt)
      punches.push({
        id: `row${row.rowNumber}-out`,
        at: outAt,
        sourceRef: `row ${row.rowNumber}`,
        confidence: 1,
      });
  }
  return { punches, warnings, rowsRead: parsed.rows.length };
}
