import type { Bar } from "../types";
import { atr, ema, hlc3, ok, percentileRank, type Series, type Slope, sma, slopeOf, stdev, trueRange } from "./core";

// Price overlays (block A of ADR-0018).

// ---- MA Ribbon Pro ----

export type RibbonLine = { id: "sma20" | "ema21" | "sma30" | "sma50" | "sma200"; label: string; values: Series; slope: Slope[] };

/** SMA 20 + EMA 21 (the Bull Market Support Band is the area between them on the weekly chart), SMA 30, 50 and 200. */
export function maRibbon(b: Bar[]): { lines: RibbonLine[]; bmsb: { lower: Series; upper: Series } } {
  const c = b.map((x) => x.c);
  const make = (id: RibbonLine["id"], label: string, values: Series): RibbonLine => ({ id, label, values, slope: slopeOf(values) });
  const s20 = sma(c, 20);
  const e21 = ema(c, 21);
  const lines = [make("sma20", "SMA 20", s20), make("ema21", "EMA 21", e21), make("sma30", "SMA 30", sma(c, 30)), make("sma50", "SMA 50", sma(c, 50)), make("sma200", "SMA 200", sma(c, 200))];
  const pair = (f: (a: number, b: number) => number): Series => s20.map((a, i) => (ok(a) && ok(e21[i]) ? f(a, e21[i] as number) : null));
  return { lines, bmsb: { lower: pair(Math.min), upper: pair(Math.max) } };
}

// ---- Bollinger Bands ----

export type Bollinger = { mid: Series; upper: Series; lower: Series; bandwidthPct: Series };

/** Bollinger Bands (period 20, 2 deviations, population stdev as TradingView). Bandwidth % = (upper - lower) / mid * 100. */
export function bollinger(c: ArrayLike<number | null>, n = 20, mult = 2): Bollinger {
  const mid = sma(c, n);
  const sd = stdev(c, n);
  const upper = mid.map((m, i) => (ok(m) && ok(sd[i]) ? m + mult * (sd[i] as number) : null));
  const lower = mid.map((m, i) => (ok(m) && ok(sd[i]) ? m - mult * (sd[i] as number) : null));
  const bandwidthPct = mid.map((m, i) => (ok(m) && m !== 0 && ok(upper[i]) && ok(lower[i]) ? (((upper[i] as number) - (lower[i] as number)) / m) * 100 : null));
  return { mid, upper, lower, bandwidthPct };
}

export type BandwidthReading = { value: number; percentile: number | null; state: "compresión" | "normal" | "expansión" };

/** Reads the last Bandwidth %: its percentile among the last `lookback` values (default 126) and a plain label (p20 / p80). */
export function bandwidthReading(bw: Series, lookback = 126): BandwidthReading | null {
  const vals = bw.filter(ok);
  const last = vals[vals.length - 1];
  if (last === undefined) return null;
  const percentile = percentileRank(bw, lookback);
  const state = percentile === null ? "normal" : percentile <= 20 ? "compresión" : percentile >= 80 ? "expansión" : "normal";
  return { value: last, percentile, state };
}

// ---- Gaussian Channel ----

export type GaussianChannel = { mid: Series; upper: Series; lower: Series; dir: ("up" | "down" | null)[] };

const binom = (n: number, k: number): number => (k === 0 || k === n ? 1 : binom(n - 1, k - 1) + binom(n - 1, k));

/** n-pole Ehlers Gaussian IIR filter: f = a^n x + sum_k (-1)^(k+1) C(n,k) (1-a)^k f[k]. History is seeded with the first finite value
 * (no transient from zero); non-finite inputs output null and keep the state. */
export function gaussianFilter(x: Series, period: number, poles: number): Series {
  const beta = (1 - Math.cos((2 * Math.PI) / period)) / (2 ** (1 / poles) - 1);
  const alpha = -beta + Math.sqrt(beta * beta + 2 * beta);
  const out: Series = Array(x.length).fill(null);
  let hist: number[] | null = null; // hist[k-1] = f[t-k]
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!ok(v)) continue;
    if (hist === null) hist = Array(poles).fill(v);
    let f = alpha ** poles * v;
    for (let k = 1; k <= poles; k++) f += (k % 2 === 1 ? 1 : -1) * binom(poles, k) * (1 - alpha) ** k * (hist[k - 1] as number);
    hist = [f, ...hist.slice(0, poles - 1)];
    out[i] = f;
  }
  return out;
}

/** Gaussian Channel (DonovanWall): filter of hlc3 +/- filter of the true range x mult. Defaults: 4 poles, period 144, mult 1.414.
 * Colour by slope of the middle line. The first `period` bars are null: the filter needs about one period to settle. */
export function gaussianChannel(b: Bar[], { period = 144, poles = 4, mult = 1.414 } = {}): GaussianChannel {
  const mid = gaussianFilter(hlc3(b), period, poles);
  const rng = gaussianFilter(trueRange(b, true), period, poles);
  const cut = (s: Series) => s.map((v, i) => (i < period ? null : v));
  const m = cut(mid);
  const r = cut(rng);
  return {
    mid: m,
    upper: m.map((v, i) => (ok(v) && ok(r[i]) ? v + (r[i] as number) * mult : null)),
    lower: m.map((v, i) => (ok(v) && ok(r[i]) ? v - (r[i] as number) * mult : null)),
    dir: slopeOf(m).map((s) => (s === "up" ? "up" : s === "down" ? "down" : null)),
  };
}

// ---- ATR Trailing Stop ----

export const ATR_STOP_MULTIPLIERS = [1.5, 2, 3] as const;
export type AtrStop = { stop: Series; dir: ("up" | "down" | null)[] };

/** ATR trailing stop (period 14). Long mode ratchets up under price; when price closes below it flips to short mode above price. */
export function atrTrailingStop(b: Bar[], { period = 14, mult = 2 } = {}): AtrStop {
  const a = atr(b, period);
  const stop: Series = Array(b.length).fill(null);
  const dir: AtrStop["dir"] = Array(b.length).fill(null);
  let prev: number | null = null;
  for (let i = 0; i < b.length; i++) {
    const ai = a[i];
    const x = b[i] as Bar;
    if (!ok(ai) || !ok(x.c)) continue;
    const loss = mult * ai;
    const c1 = i > 0 && ok((b[i - 1] as Bar).c) ? (b[i - 1] as Bar).c : x.c;
    let t: number;
    if (prev === null) t = x.c - loss;
    else if (x.c > prev && c1 > prev) t = Math.max(prev, x.c - loss);
    else if (x.c < prev && c1 < prev) t = Math.min(prev, x.c + loss);
    else t = x.c > prev ? x.c - loss : x.c + loss;
    stop[i] = t;
    dir[i] = x.c > t ? "up" : "down";
    prev = t;
  }
  return { stop, dir };
}

// ---- Logarithmic regression bands ----

export type LogRegression = { mid: Series; bands: { k: number; upper: Series; lower: Series }[]; slopePerBar: number | null; r2: number | null };

/** Least-squares line of ln(close) against the bar index over the WHOLE series, with +/- k standard deviations of the residuals.
 * It is a descriptive overlay (the fit sees the full sample, so it is not point-in-time and never feeds a rule). Null with < 30 valid closes. */
export function logRegressionBands(c: ArrayLike<number | null>, ks: readonly number[] = [1, 2]): LogRegression {
  const n = c.length;
  const pts: { i: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const v = c[i];
    if (ok(v) && v > 0) pts.push({ i, y: Math.log(v) });
  }
  const empty: LogRegression = { mid: Array(n).fill(null), bands: ks.map((k) => ({ k, upper: Array(n).fill(null), lower: Array(n).fill(null) })), slopePerBar: null, r2: null };
  if (pts.length < 30) return empty;
  const m = pts.length;
  const mx = pts.reduce((a, p) => a + p.i, 0) / m;
  const my = pts.reduce((a, p) => a + p.y, 0) / m;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of pts) {
    sxy += (p.i - mx) * (p.y - my);
    sxx += (p.i - mx) ** 2;
    syy += (p.y - my) ** 2;
  }
  if (sxx === 0) return empty;
  const slope = sxy / sxx;
  const icpt = my - slope * mx;
  const sd = Math.sqrt(pts.reduce((a, p) => a + (p.y - (icpt + slope * p.i)) ** 2, 0) / m);
  const line = (i: number) => icpt + slope * i;
  const valid = (i: number) => ok(c[i]) && (c[i] as number) > 0;
  const series = (f: (i: number) => number): Series => Array.from({ length: n }, (_, i) => (valid(i) ? Math.exp(f(i)) : null));
  return {
    mid: series(line),
    bands: ks.map((k) => ({ k, upper: series((i) => line(i) + k * sd), lower: series((i) => line(i) - k * sd) })),
    slopePerBar: slope,
    r2: syy === 0 ? null : (sxy * sxy) / (sxx * syy),
  };
}
