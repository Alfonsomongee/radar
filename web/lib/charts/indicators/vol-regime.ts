import { isIntraday, type Tf } from "../timeframes";
import type { Bar } from "../types";
import { type Series } from "./core";
import { periodsPerYear, pos, rollingRank, sampleVariance } from "./quant-common";

// Range-based volatility with a rolling percentile (block C of ADR-0018). Display only.
//  - Daily or longer: Yang-Zhang (2000), the minimum-variance unbiased estimator that handles overnight jumps and drift.
//  - Intraday: Garman-Klass (1980), which uses the bar's own open/high/low/close (it ignores the overnight gap by construction).
// Both are annualised and exposed as a fraction (0.25 = 25 %).

export type VolEstimator = "YZ" | "GK";
export type VolRegime = { estimator: VolEstimator; n: number; periodsPerYear: number; values: Series; pct: Series };

export const VOL_WINDOWS = { YZ: { stock: 21, crypto: 30 }, GK: { stock: 21, crypto: 24 } } as const;
export const VOL_PERCENTILE_WINDOW = 252;
export const VOL_PERCENTILE_MIN = 21;

/** Yang-Zhang volatility over the last `n` bars (needs `n` + 1 bars: the overnight term uses the previous close). Annualised by sqrt(`ppy`).
 * o = ln(O/Cprev), c = ln(C/O), u = ln(H/O), d = ln(L/O); sigma^2 = s_o^2 + k s_c^2 + (1 - k) s_RS^2 with SAMPLE variances (n - 1) for o and c, the plain mean for
 * Rogers-Satchell, and k = 0.34 / (1.34 + (n + 1) / (n - 1)). Floored at 0. Null while warming up or when a price in the window is not positive. */
export function yangZhang(bars: Bar[], n: number, ppy: number): Series {
  const out: Series = Array(bars.length).fill(null);
  if (n < 2) return out;
  const k = 0.34 / (1.34 + (n + 1) / (n - 1));
  for (let t = n; t < bars.length; t++) {
    const o: number[] = [];
    const c: number[] = [];
    let rs = 0;
    let valid = true;
    for (let i = t - n + 1; i <= t && valid; i++) {
      const b = bars[i] as Bar;
      const prev = bars[i - 1] as Bar;
      if (!pos(b.o) || !pos(b.h) || !pos(b.l) || !pos(b.c) || !pos(prev.c)) {
        valid = false;
        break;
      }
      const oi = Math.log(b.o / prev.c);
      const ci = Math.log(b.c / b.o);
      const ui = Math.log(b.h / b.o);
      const di = Math.log(b.l / b.o);
      o.push(oi);
      c.push(ci);
      rs += ui * (ui - ci) + di * (di - ci);
    }
    if (!valid) continue;
    const variance = Math.max(0, sampleVariance(o) + k * sampleVariance(c) + (1 - k) * (rs / n));
    out[t] = Math.sqrt(ppy * variance);
  }
  return out;
}

/** Garman-Klass volatility over the last `n` bars: mean of 0.5 ln(H/L)^2 - (2 ln 2 - 1) ln(C/O)^2, floored at 0, annualised by sqrt(`ppy`). */
export function garmanKlass(bars: Bar[], n: number, ppy: number): Series {
  const out: Series = Array(bars.length).fill(null);
  if (n < 1) return out;
  const coef = 2 * Math.LN2 - 1;
  const term: Series = bars.map((b) => (pos(b.o) && pos(b.h) && pos(b.l) && pos(b.c) ? 0.5 * Math.log(b.h / b.l) ** 2 - coef * Math.log(b.c / b.o) ** 2 : null));
  for (let t = n - 1; t < bars.length; t++) {
    let s = 0;
    let valid = true;
    for (let i = t - n + 1; i <= t; i++) {
      const v = term[i];
      if (v === null || v === undefined) {
        valid = false;
        break;
      }
      s += v;
    }
    if (valid) out[t] = Math.sqrt(ppy * Math.max(0, s / n));
  }
  return out;
}

/** The estimator that fits the timeframe, with its window, annualisation and the rolling percentile (up to 252 bars) used to read the volatility regime. */
export function volRegime(bars: Bar[], { tf, kind }: { tf: Tf; kind: "stock" | "crypto" }): VolRegime {
  const estimator: VolEstimator = isIntraday(tf) ? "GK" : "YZ";
  const n = VOL_WINDOWS[estimator][kind];
  const ppy = periodsPerYear(kind, tf);
  const values = estimator === "YZ" ? yangZhang(bars, n, ppy) : garmanKlass(bars, n, ppy);
  return { estimator, n, periodsPerYear: ppy, values, pct: rollingRank(values, VOL_PERCENTILE_WINDOW, VOL_PERCENTILE_MIN) };
}
