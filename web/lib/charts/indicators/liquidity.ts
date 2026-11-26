import type { Bar } from "../types";
import { ok, type Series } from "./core";
import { pos, type QuantTf, rollingRank, rollingZ, sampleVariance, zWindowFor } from "./quant-common";

// Liquidity and flow indicators of block C (ADR-0018). Display only. Point-in-time: the value at bar t only reads bars <= t.
//
// Dollar volume D = close x volume. The chart's stock feed is split-adjusted only (`adjustment=split`): closes are scaled by the split factor and volumes by its
// inverse, so D keeps its raw monetary value across splits (a dividend adjustment would scale the closes but not the volumes and inflate the history of D).

// ---- Abnormal dollar volume + Amihud ILLIQ ----

export type AbnormalDvolIlliq = {
  /** Dollar volume (null when close or volume are not positive). */
  dvol: Series;
  /** eta_t = ln(D_t) - mean(ln D) of the 5 previous bars (Goyenko et al. 2024 style innovation); strictly lagged. */
  eta: Series;
  /** Rolling position (0-100) of D_t among the last 50 bars. */
  volPct: Series;
  /** true when eta > 0.7 or the volume percentile >= 80: a high-turnover regime (short-term reversal tends to turn into momentum). */
  highTurnoverAlert: (boolean | null)[];
  /** Amihud ILLIQ over the last 21 bars: mean of |C_t / C_{t-1} - 1| / D_t on the valid bars. */
  illiq: Series;
  /** ln(ILLIQ x 1e9): keeps the scale readable for mega-caps. Null when ILLIQ is 0 or missing. */
  logIlliq: Series;
  /** Rolling z-score of logIlliq over 63 bars (at least 21 valid). */
  illiqZ: Series;
};

export const DVOL_ETA_LAG = 5;
export const DVOL_ETA_ALERT = 0.7;
export const DVOL_PCT_WINDOW = 50;
export const DVOL_PCT_MIN = 20;
export const DVOL_PCT_ALERT = 80;
export const AMIHUD_WINDOW = 21;
export const AMIHUD_MIN_VALID = 11;
export const ILLIQ_Z_WINDOW = 63;
export const ILLIQ_Z_MIN = 21;

export function abnormalDvolIlliq(bars: Bar[]): AbnormalDvolIlliq {
  const n = bars.length;
  const dvol: Series = bars.map((b) => (pos(b.c) && ok(b.v) && b.v > 0 ? b.c * b.v : null));
  const ln: Series = dvol.map((d) => (d !== null && d > 0 ? Math.log(d) : null));

  const eta: Series = ln.map((v, t) => {
    if (v === null || t < DVOL_ETA_LAG) return null;
    let s = 0;
    for (let i = t - DVOL_ETA_LAG; i < t; i++) {
      const w = ln[i];
      if (w === null || w === undefined) return null;
      s += w;
    }
    return v - s / DVOL_ETA_LAG;
  });
  const volPct = rollingRank(dvol, DVOL_PCT_WINDOW, DVOL_PCT_MIN);
  const highTurnoverAlert = eta.map((e, i) => {
    const p = volPct[i] ?? null;
    if (e === null && p === null) return null;
    return (e !== null && e > DVOL_ETA_ALERT) || (p !== null && p >= DVOL_PCT_ALERT);
  });

  const impact: Series = bars.map((b, i) => {
    const prev = i > 0 ? (bars[i - 1] as Bar) : null;
    const d = dvol[i];
    return prev && pos(prev.c) && pos(b.c) && d !== null && d !== undefined && d > 0 ? Math.abs(b.c / prev.c - 1) / d : null;
  });
  const illiq: Series = Array(n).fill(null);
  const logIlliq: Series = Array(n).fill(null);
  for (let t = AMIHUD_WINDOW - 1; t < n; t++) {
    let s = 0;
    let k = 0;
    for (let i = t - AMIHUD_WINDOW + 1; i <= t; i++) {
      const v = impact[i];
      if (v === null || v === undefined) continue;
      s += v;
      k++;
    }
    if (k < AMIHUD_MIN_VALID) continue;
    illiq[t] = s / k;
    if (s > 0) logIlliq[t] = Math.log((s / k) * 1e9);
  }
  const illiqZ: Series = logIlliq.map((v, t) => {
    if (v === null) return null;
    const w: number[] = [];
    for (let i = Math.max(0, t - ILLIQ_Z_WINDOW + 1); i <= t; i++) {
      const x = logIlliq[i];
      if (x !== null && x !== undefined) w.push(x);
    }
    if (w.length < ILLIQ_Z_MIN) return null;
    const m = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(sampleVariance(w));
    return sd > 0 ? (v - m) / sd : null;
  });
  return { dvol, eta, volPct, highTurnoverAlert, illiq, logIlliq, illiqZ };
}

// ---- Abdi-Ranaldo (2017) closing-range spread, consistent version ----

export type SpreadArm = {
  w: number;
  /** Estimated proportional spread as a fraction. */
  spread: Series;
  /** The same in basis points (spread x 10 000). */
  bps: Series;
  /** Rolling position (0-100) among the last 252 bars. */
  pct: Series;
  /** Causal rolling z-score of `bps` over 63 daily / 26 weekly bars (at least 21 / 12 valid values; null when the deviation is below 1e-8). Gives the liquidity-stress veto a real scale. */
  arSpreadZ: Series;
};

export const ARM_WINDOWS = { stock: 21, crypto: 30 } as const;

/** AR spread: c = ln(close), eta = mean of ln(high) and ln(low); x_i = 4 (c_{i-1} - eta_{i-1}) (c_{i-1} - eta_i). The mean of x over the last `w` bars is taken BEFORE the
 * square root and truncated at 0 only afterwards (truncating each term would bias the estimate with the volatility). Needs `w` + 1 bars.
 * Causality: the pair (i - 1, i) uses c_{i-1}, eta_{i-1} and eta_i and is stored at i (the bar that has just closed), never at i - 1: the value at t reads bars <= t only. */
export function spreadArm(bars: Bar[], w: number, tf: QuantTf = "1d"): SpreadArm {
  const n = bars.length;
  const x: Series = Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const a = bars[i - 1] as Bar;
    const b = bars[i] as Bar;
    if (![a.c, a.h, a.l, b.h, b.l].every(pos)) continue;
    const cPrev = Math.log(a.c);
    const etaPrev = (Math.log(a.h) + Math.log(a.l)) / 2;
    const eta = (Math.log(b.h) + Math.log(b.l)) / 2;
    x[i] = 4 * (cPrev - etaPrev) * (cPrev - eta);
  }
  const spread: Series = Array(n).fill(null);
  for (let t = w; t < n && w >= 1; t++) {
    let s = 0;
    let valid = true;
    for (let i = t - w + 1; i <= t; i++) {
      const v = x[i];
      if (v === null || v === undefined) {
        valid = false;
        break;
      }
      s += v;
    }
    if (valid) spread[t] = Math.sqrt(Math.max(0, s / w));
  }
  const bps = spread.map((v) => (v === null ? null : v * 10_000));
  const z = zWindowFor(tf);
  return { w, spread, bps, pct: rollingRank(spread, 252, 21), arSpreadZ: rollingZ(bps, z.window, z.min) };
}
