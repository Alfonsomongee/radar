// Return of the assets (time-weighted, TWR) and return of your money (money-weighted, TIR/IRR),
// pure. TWR chains the periods and ignores when you put money in: it judges the investments.
// TIR weighs each euro by the time it was invested: it is your actual result. TIR − TWR is the
// "behaviour gap": positive if the timing of your contributions helped, negative if it hurt.
import type { CurvePoint } from "./period";

const DAY = 86_400_000;
const years = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / (365.25 * DAY);

/** Chain-linked TWR over the curve. Each period uses Modified Dietz with the flow at mid-period:
 * r = (V1 − V0 − F) / (V0 + F/2), F = invested1 − invested0. Periods with no capital are skipped. */
export function twr(curve: CurvePoint[]): number | null {
  if (curve.length < 2) return null;
  let g = 1;
  let used = 0;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1] as CurvePoint;
    const b = curve[i] as CurvePoint;
    const f = b.invested - a.invested;
    const base = a.value + f / 2;
    if (base <= 0) continue;
    g *= 1 + (b.value - a.value - f) / base;
    used++;
  }
  return used ? g - 1 : null;
}

/** Annualised rate of a cumulative return over `y` years (the plain return under a year). */
export function annualise(total: number | null, y: number): number | null {
  if (total === null || !(y > 0)) return null;
  if (y < 1) return total;
  return total <= -1 ? -1 : (1 + total) ** (1 / y) - 1;
}

export type Flow = { date: string; amount: number }; // negative = money you put in

/** Annual internal rate of return of dated flows (XIRR, bisection). Null if it has no sign change. */
export function xirr(flows: Flow[]): number | null {
  const fs = flows.filter((f) => Math.abs(f.amount) > 1e-9);
  if (fs.length < 2 || !fs.some((f) => f.amount > 0) || !fs.some((f) => f.amount < 0)) return null;
  const t0 = fs.reduce((m, f) => (f.date < m ? f.date : m), fs[0]?.date as string);
  const npv = (r: number) => fs.reduce((s, f) => s + f.amount / (1 + r) ** years(t0, f.date), 0);
  let lo = -0.9999;
  let hi = 100;
  let flo = npv(lo);
  if (flo * npv(hi) > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-9) return mid;
    if (fm * flo < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

/** TIR of the curve: the start value as money put in, each net contribution, the end value out. */
export function curveIrr(curve: CurvePoint[]): number | null {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (!first || !last || first === last) return null;
  const flows: Flow[] = [{ date: first.date, amount: -first.value }];
  for (let i = 1; i < curve.length; i++) {
    const f = (curve[i] as CurvePoint).invested - (curve[i - 1] as CurvePoint).invested;
    if (f !== 0) flows.push({ date: (curve[i] as CurvePoint).date, amount: -f });
  }
  flows.push({ date: last.date, amount: last.value });
  return xirr(flows);
}

export type Returns = {
  from: string;
  to: string;
  years: number;
  twr: number | null; // cumulative
  twrAnnual: number | null;
  irr: number | null; // annual (already a rate)
  gap: number | null; // irr − twrAnnual, percentage points as a fraction
  gain: number; // value change minus net contributions (EUR)
};

export function returnsOf(curve: CurvePoint[]): Returns | null {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (!first || !last || first === last) return null;
  const y = years(first.date, last.date);
  const t = twr(curve);
  const ta = annualise(t, y);
  // Under a year the TIR is still an annual rate; compare it with the TWR over the same span.
  const i = curveIrr(curve);
  const irrComparable = i === null ? null : y < 1 ? (1 + i) ** y - 1 : i;
  return {
    from: first.date,
    to: last.date,
    years: y,
    twr: t,
    twrAnnual: ta,
    irr: irrComparable,
    gap: irrComparable !== null && ta !== null ? irrComparable - ta : null,
    gain: last.value - first.value - (last.invested - first.invested),
  };
}

/** Curve points from the last one on or before `from` to the end (a base for the window). */
export function since(curve: CurvePoint[], from: string): CurvePoint[] {
  let i = curve.findIndex((p) => p.date > from);
  if (i === -1) return curve.slice(-1);
  i = Math.max(i - 1, 0);
  return curve.slice(i);
}

/** Per-asset TIR from its own buys and sells (EUR) and its value today. */
export function assetIrr(trades: { date: string; eur: number; side: "buy" | "sell" }[], valueNow: number, today: string): number | null {
  return xirr([...trades.map((t) => ({ date: t.date, amount: t.side === "buy" ? -t.eur : t.eur })), { date: today, amount: valueNow }]);
}
