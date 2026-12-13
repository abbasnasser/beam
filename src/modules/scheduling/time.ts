/**
 * Calendar and time helpers for scheduling. Pure functions, no database.
 * Work dates are "YYYY-MM-DD" strings in the organization's time zone. Shift
 * times are converted to real instants with Intl, so DST and overnight shifts
 * come out right.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export function parseHHMM(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Invalid time "${value}". Use HH:MM.`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthDays(year: number, month: number): string[] {
  return Array.from({ length: daysInMonth(year, month) }, (_, i) => ymd(year, month, i + 1));
}

export function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Weekday of a "YYYY-MM-DD" string: 0 = Sunday .. 6 = Saturday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The day after a "YYYY-MM-DD" string. */
export function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** Offset in ms of `timeZone` from UTC at a given instant (positive east of UTC). */
function zoneOffsetMs(timeZone: string, instantMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instantMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/** Converts a wall-clock time on a calendar date in `timeZone` to a UTC instant. */
export function zonedToInstant(date: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, min] = [Math.floor(parseHHMM(hhmm) / 60), parseHHMM(hhmm) % 60];
  const naive = Date.UTC(y, m - 1, d, h, min);
  // Two passes settle the offset on either side of a DST change.
  const first = naive - zoneOffsetMs(timeZone, naive);
  const second = naive - zoneOffsetMs(timeZone, first);
  return new Date(second);
}

export interface ShiftTiming {
  startsAt: Date;
  endsAt: Date;
  /** Scheduled minutes from start to end. */
  spanMinutes: number;
  /** Paid minutes: span minus unpaid break, plus paid break. */
  paidMinutes: number;
  crossesMidnight: boolean;
}

/**
 * Computes the real start and end of a template on a work date. An end at or
 * before the start means the shift crosses midnight, so its end falls on the
 * next calendar day.
 */
export function shiftTiming(
  template: { startTime: string; endTime: string; breakMinutes: number; paidBreakMinutes: number },
  workDate: string,
  timeZone: string,
): ShiftTiming {
  const startMin = parseHHMM(template.startTime);
  const endMin = parseHHMM(template.endTime);
  const crossesMidnight = endMin <= startMin;
  const spanMinutes = (crossesMidnight ? endMin + 24 * 60 : endMin) - startMin;
  const startsAt = zonedToInstant(workDate, template.startTime, timeZone);
  const endsAt = new Date(startsAt.getTime() + spanMinutes * 60_000);
  const paidMinutes = Math.max(0, spanMinutes - template.breakMinutes + template.paidBreakMinutes);
  return { startsAt, endsAt, spanMinutes, paidMinutes, crossesMidnight };
}
