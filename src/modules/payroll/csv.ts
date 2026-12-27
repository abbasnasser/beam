/** One CSV cell. Text that a spreadsheet would run as a formula is prefixed with an apostrophe. */
export function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function csvRows(rows: string[][]): string {
  return rows.map((row) => row.join(",")).join("\r\n") + "\r\n";
}
