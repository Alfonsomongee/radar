// Monthly report (PROPUESTA_MEJORAS_2, P10), pure: the months covered by the wealth curve and the
// curve window of one month (from the last point of the previous month to the last of the month).
import type { CurvePoint } from "./period";

export const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return `${MONTH_NAMES[m - 1]} de ${y}`;
}

/** Months with at least one curve point, newest first. */
export function curveMonths(curve: CurvePoint[]): string[] {
  return [...new Set(curve.map((p) => p.date.slice(0, 7)))].sort().reverse();
}

/** Curve points of month `ym` with the previous month's last point as the base (if any). */
export function monthWindow(curve: CurvePoint[], ym: string): CurvePoint[] {
  const inMonth = curve.filter((p) => p.date.slice(0, 7) === ym);
  const base = [...curve].reverse().find((p) => p.date.slice(0, 7) < ym);
  return base ? [base, ...inMonth] : inMonth;
}

/** Curve up to the end of month `ym` (for the year-to-date figures as of that month). */
export function upToMonth(curve: CurvePoint[], ym: string): CurvePoint[] {
  return curve.filter((p) => p.date.slice(0, 7) <= ym);
}

/** First and last day of month `ym`. */
export function monthBounds(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
}
