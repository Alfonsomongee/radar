// US equity session calendar (America/New_York). Pure: every function takes the instant it needs.
// Holidays are a short fixed table (2026-2027); early closes (13:00) are ignored: this only gates auto-refresh.

const ET = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
});

export const PRE_START = 4 * 60; // 04:00 ET
export const REGULAR_START = 9 * 60 + 30;
export const REGULAR_END = 16 * 60;
export const POST_END = 20 * 60;

export type Session = "pre" | "regular" | "post" | "closed";

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };

export const NYSE_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

export function etParts(tSec: number): { date: string; minutes: number; weekday: number } {
  const p: Record<string, string> = {};
  for (const x of ET.formatToParts(new Date(tSec * 1000))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WEEKDAY[p.weekday ?? ""] ?? -1 };
}

export function sessionAt(tSec: number): Session {
  const { minutes } = etParts(tSec);
  if (minutes >= REGULAR_START && minutes < REGULAR_END) return "regular";
  if (minutes >= PRE_START && minutes < REGULAR_START) return "pre";
  if (minutes >= REGULAR_END && minutes < POST_END) return "post";
  return "closed";
}

export function isTradingDay(date: string, weekday: number): boolean {
  return weekday >= 1 && weekday <= 5 && !NYSE_HOLIDAYS.has(date);
}

/** True when auto-refresh makes sense: a trading day and inside the regular session (or 04:00-20:00 ET with `ext`). */
export function isMarketOpen(nowMs: number, ext: boolean): boolean {
  const { date, minutes, weekday } = etParts(Math.floor(nowMs / 1000));
  if (!isTradingDay(date, weekday)) return false;
  return ext ? minutes >= PRE_START && minutes < POST_END : minutes >= REGULAR_START && minutes < REGULAR_END;
}

/** Start (Unix s) of the session-anchored bucket of `minutes` that contains `tSec`: regular buckets begin at 09:30 ET,
 * pre-market at 04:00 and post-market at 16:00; a bucket never crosses a session boundary. `null` when the market is closed. */
export function sessionBucketStart(tSec: number, minutes: number): number | null {
  const { minutes: m } = etParts(tSec);
  const anchor = m >= REGULAR_START && m < REGULAR_END ? REGULAR_START : m >= PRE_START && m < REGULAR_START ? PRE_START : m >= REGULAR_END && m < POST_END ? REGULAR_END : null;
  if (anchor === null) return null;
  const start = anchor + Math.floor((m - anchor) / minutes) * minutes;
  return tSec - (tSec % 60) - (m - start) * 60;
}
