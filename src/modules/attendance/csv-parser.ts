/**
 * Deterministic CSV parser for attendance sheets. AI may help interpret unfamiliar
 * headers, but rows and cells always come from this parser.
 */

export interface CsvRow {
  rowNumber: number; // 1-based line number in the source
  cells: string[];
}

export interface CsvParseResult {
  delimiter: "," | ";" | "\t";
  headers: string[];
  rows: CsvRow[];
  warnings: string[];
}

export const MAX_CSV_ROWS = 2000;

/** Picks the delimiter that gives the most consistent column count on the first lines. */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const sample = text
    .split(/\r?\n/)
    .slice(0, 5)
    .filter((l) => l.length > 0);
  const candidates = [",", ";", "\t"] as const;
  let best: "," | ";" | "\t" = ",";
  let bestScore = -1;
  for (const d of candidates) {
    const counts = sample.map((line) => splitLine(line, d).length);
    if (counts.length === 0) continue;
    const width = counts[0]!;
    const consistent = counts.filter((c) => c === width).length;
    const score = width > 1 ? consistent * 10 + width : 0;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Splits one line with RFC 4180 quoting ("" escapes a quote). */
export function splitLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseCsv(text: string): CsvParseResult {
  const warnings: string[] = [];
  const delimiter = detectDelimiter(text);
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const nonEmpty: CsvRow[] = [];
  lines.forEach((line, index) => {
    if (line.trim().length === 0) return;
    nonEmpty.push({ rowNumber: index + 1, cells: splitLine(line, delimiter) });
  });
  if (nonEmpty.length === 0) return { delimiter, headers: [], rows: [], warnings: ["The file has no rows."] };

  const headers = nonEmpty[0]!.cells.map((h) => h.toLowerCase());
  const body = nonEmpty.slice(1);
  if (body.length > MAX_CSV_ROWS) {
    warnings.push(`The file has more than ${MAX_CSV_ROWS} rows; only the first ${MAX_CSV_ROWS} were read.`);
  }
  const rows = body.slice(0, MAX_CSV_ROWS);
  for (const row of rows) {
    if (row.cells.length !== headers.length) {
      warnings.push(
        `Row ${row.rowNumber} has ${row.cells.length} columns; the header has ${headers.length}.`,
      );
    }
  }
  return { delimiter, headers, rows, warnings };
}
