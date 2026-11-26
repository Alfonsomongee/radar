// Live evaluation of the model portfolio (STRATEGY §11): per signal in R, plus averages
// of the stored outcomes. Pure functions. Thresholds mirror strategy_a_v1.yaml `review`.
import type { SignalEvent } from "./signals";

export const REVIEW = { minClosedSignals: 30, maxExpectancyR: 0 } as const;

export type SignalLike = { id: string; trigger_price: number; stop0: number; r_usd: number; blocked_by: string | null };
export type OutcomeLike = {
  signal_id: string;
  horizon: number;
  ret_usd: number | null;
  ret_eur: number | null;
  spy_ret_usd: number | null;
  spy_ret_eur: number | null;
  sector_ret_usd: number | null;
  mfe_r: number | null;
  mae_r: number | null;
};

/** Result in R of a closed signal; an X4 half sale counts for its fraction. */
export function resultR(sig: SignalLike, ev: SignalEvent[]): number | null {
  const fill = ev.find((e) => e.type === "TRIGGERED")?.price;
  const close = ev.find((e) => e.type === "CLOSED");
  if (fill == null || !close || close.price == null || sig.r_usd <= 0) return null;
  const half = ev.find((e) => e.type === "EARNINGS_REDUCE");
  const r = sig.r_usd;
  if (half && half.price != null) return (0.5 * (half.price - fill) + 0.5 * (close.price - fill)) / r;
  return (close.price - fill) / r;
}

export type Summary = {
  signals: number;
  resolved: number; // triggered or ended without trigger
  triggered: number;
  triggerRate: number | null;
  closed: number;
  winRate: number | null;
  expectancyR: number | null;
  profitFactor: number | null;
  avgSlippage: number | null; // (fill - trigger) / trigger
  inReview: boolean;
};

export function summarize(sigs: SignalLike[], events: SignalEvent[]): Summary {
  const by = new Map<string, SignalEvent[]>();
  for (const e of events) by.set(e.signal_id, [...(by.get(e.signal_id) ?? []), e]);
  let resolved = 0;
  let triggered = 0;
  const rs: number[] = [];
  const slip: number[] = [];
  for (const s of sigs) {
    const ev = by.get(s.id) ?? [];
    const trig = ev.find((e) => e.type === "TRIGGERED");
    if (trig) {
      triggered++;
      resolved++;
      if (trig.price != null && s.trigger_price > 0) slip.push((trig.price - s.trigger_price) / s.trigger_price);
    } else if (ev.some((e) => ["EXPIRED", "GAPPED_OVER", "INVALIDATED"].includes(e.type))) resolved++;
    const r = resultR(s, ev);
    if (r !== null) rs.push(r);
  }
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r < 0);
  const lossSum = -losses.reduce((a, b) => a + b, 0);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const expectancyR = mean(rs);
  return {
    signals: sigs.length,
    resolved,
    triggered,
    triggerRate: resolved ? triggered / resolved : null,
    closed: rs.length,
    winRate: rs.length ? wins.length / rs.length : null,
    expectancyR,
    profitFactor: lossSum > 0 ? wins.reduce((a, b) => a + b, 0) / lossSum : null,
    avgSlippage: mean(slip),
    inReview: rs.length >= REVIEW.minClosedSignals && expectancyR !== null && expectancyR < REVIEW.maxExpectancyR,
  };
}

export type HorizonRow = {
  horizon: number;
  n: number;
  retUsd: number | null;
  vsSpyUsd: number | null;
  vsSectorUsd: number | null;
  retEur: number | null;
  vsSpyEur: number | null;
  mfeR: number | null;
  maeR: number | null;
};

export function byHorizon(outs: OutcomeLike[], horizons = [21, 63, 126, 252]): HorizonRow[] {
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null && Number.isFinite(x));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  return horizons.map((h) => {
    const o = outs.filter((x) => x.horizon === h);
    const diff = (a: keyof OutcomeLike, b: keyof OutcomeLike) =>
      avg(o.map((x) => (x[a] == null || x[b] == null ? null : (x[a] as number) - (x[b] as number))));
    return {
      horizon: h,
      n: o.length,
      retUsd: avg(o.map((x) => x.ret_usd)),
      vsSpyUsd: diff("ret_usd", "spy_ret_usd"),
      vsSectorUsd: diff("ret_usd", "sector_ret_usd"),
      retEur: avg(o.map((x) => x.ret_eur)),
      vsSpyEur: diff("ret_eur", "spy_ret_eur"),
      mfeR: avg(o.map((x) => x.mfe_r)),
      maeR: avg(o.map((x) => x.mae_r)),
    };
  });
}
