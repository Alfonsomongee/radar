// Period views of the wealth curve (pure). The change in a period discounts the money you put in
// or took out: gain = (value_end − value_start) − (invested_end − invested_start).

export type Period = "1m" | "3m" | "1a" | "max";
export const PERIODS: { key: Period; label: string; days: number | null }[] = [
  { key: "1m", label: "1M", days: 31 },
  { key: "3m", label: "3M", days: 92 },
  { key: "1a", label: "1A", days: 366 },
  { key: "max", label: "Máx", days: null },
];
export const PERIOD_TEXT: Record<Period, string> = { "1m": "en 1 mes", "3m": "en 3 meses", "1a": "en 1 año", max: "desde el inicio" };

export function parsePeriod(x: unknown, fallback: Period = "1a"): Period {
  return PERIODS.some((p) => p.key === x) ? (x as Period) : fallback;
}

export type CurvePoint = { date: string; value: number; invested: number };

/** Points from the first one on or before the period start (so the change has a base) to the end. */
export function inPeriod(curve: CurvePoint[], period: Period): CurvePoint[] {
  const days = PERIODS.find((p) => p.key === period)?.days ?? null;
  if (days === null || curve.length === 0) return curve;
  const end = curve[curve.length - 1] as CurvePoint;
  const start = new Date(Date.parse(`${end.date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  let i = curve.findIndex((p) => p.date >= start);
  if (i === -1) return curve.slice(-1);
  if (i > 0 && (curve[i] as CurvePoint).date > start) i -= 1;
  return curve.slice(i);
}

/** Gain in the period net of contributions, and its share of the starting value (null without a base). */
export function periodChange(points: CurvePoint[]): { gain: number; pct: number | null; from: string; to: string } | null {
  if (points.length < 2) return null;
  const a = points[0] as CurvePoint;
  const b = points[points.length - 1] as CurvePoint;
  const gain = b.value - a.value - (b.invested - a.invested);
  // Base: the starting value plus what was added during the period (a simple, honest denominator).
  const base = a.value + Math.max(0, b.invested - a.invested);
  return { gain, pct: base > 0 ? gain / base : null, from: a.date, to: b.date };
}
