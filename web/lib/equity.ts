// Model-portfolio curve in R (STRATEGY §11): every operable signal that triggered, marked to
// market daily with the stored closes. An X4 half sale counts for its fraction, like
// `resultR`. Pure functions; no sizing is needed, so it works before capital_eur exists.
import type { SignalLike } from "./performance";
import type { SignalEvent } from "./signals";

export type CurveSignal = SignalLike & { symbol: string };
export type CloseSeries = Record<string, { date: string; close: number }[]>;
export type CurvePoint = { date: string; value: number };

export type Curve = {
  points: CurvePoint[]; // cumulative R (realised + open) per session
  maxDrawdownR: number | null; // largest peak-to-trough fall of the curve, peak starting at 0
  avgOpen: number | null; // mean number of open positions per session
  openNow: number;
};

type Leg = {
  sym: string;
  r: number;
  fill: number;
  fillDay: string;
  half?: { px: number; day: string };
  exit?: { px: number; day: string };
};

function legOf(sig: CurveSignal, ev: SignalEvent[]): Leg | null {
  const t = ev.find((e) => e.type === "TRIGGERED");
  if (!t || t.price == null || sig.r_usd <= 0) return null;
  const h = ev.find((e) => e.type === "EARNINGS_REDUCE");
  const c = ev.find((e) => e.type === "CLOSED");
  return {
    sym: sig.symbol,
    r: sig.r_usd,
    fill: t.price,
    fillDay: t.ts.slice(0, 10),
    half: h && h.price != null ? { px: h.price, day: h.ts.slice(0, 10) } : undefined,
    exit: c && c.price != null ? { px: c.price, day: c.ts.slice(0, 10) } : undefined,
  };
}

/** P&L in R of one leg at the close of `day`. */
function pnlR(l: Leg, day: string, px: number | undefined): number {
  if (day < l.fillDay) return 0;
  const halfDone = l.half !== undefined && day >= l.half.day;
  const realised = halfDone && l.half ? 0.5 * (l.half.px - l.fill) : 0;
  const left = halfDone ? 0.5 : 1;
  if (l.exit && day >= l.exit.day) return (realised + left * (l.exit.px - l.fill)) / l.r;
  return (realised + left * ((px ?? l.fill) - l.fill)) / l.r;
}

export function modelCurve(sigs: CurveSignal[], events: SignalEvent[], closes: CloseSeries, dates: string[]): Curve {
  const by = new Map<string, SignalEvent[]>();
  for (const e of events) by.set(e.signal_id, [...(by.get(e.signal_id) ?? []), e]);
  const legs = sigs.flatMap((s) => {
    const l = legOf(s, by.get(s.id) ?? []);
    return l ? [l] : [];
  });
  if (!legs.length) return { points: [], maxDrawdownR: null, avgOpen: null, openNow: 0 };
  const first = legs.map((l) => l.fillDay).sort()[0] ?? "";
  const days = [...dates].sort().filter((d) => d >= first);
  // forward-filled close per symbol and session
  const maps = new Map<string, Map<string, number>>();
  for (const sym of new Set(legs.map((l) => l.sym))) {
    const raw = new Map((closes[sym] ?? []).map((c) => [c.date, c.close]));
    const m = new Map<string, number>();
    let last: number | undefined;
    for (const d of [...raw.keys(), ...days].sort()) {
      const v = raw.get(d);
      if (v !== undefined) last = v;
      if (last !== undefined) m.set(d, last);
    }
    maps.set(sym, m);
  }
  const points: CurvePoint[] = [];
  let peak = 0;
  let dd = 0;
  let openSum = 0;
  let openNow = 0;
  for (const d of days) {
    let v = 0;
    let open = 0;
    for (const l of legs) {
      v += pnlR(l, d, maps.get(l.sym)?.get(d));
      if (d >= l.fillDay && !(l.exit && d >= l.exit.day)) open++;
    }
    points.push({ date: d, value: v });
    peak = Math.max(peak, v);
    dd = Math.max(dd, peak - v);
    openSum += open;
    openNow = open;
  }
  return { points, maxDrawdownR: dd, avgOpen: days.length ? openSum / days.length : null, openNow };
}
