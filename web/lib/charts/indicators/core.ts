import type { Bar } from "../types";

// Numeric building blocks of the chart indicators (ADR-0018). Display only: the strategy never reads them.
// Conventions: every output array is aligned to its input; `null` = warm-up or missing data. A non-finite input
// (NaN, Infinity, null) is treated as missing: rolling windows containing one return `null`, and recursive filters
// (EMA, RMA, Gaussian) output `null` at that index and keep their previous state.

export type Series = (number | null)[];
export const ok = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const at = (x: ArrayLike<number | null>, i: number): number | null => {
  const v = i >= 0 && i < x.length ? x[i] : null;
  return ok(v) ? v : null;
};

/** Rolling window helper: `f` receives the window values (all finite) or the output is null. */
function rolling(x: ArrayLike<number | null>, n: number, f: (w: number[]) => number | null): Series {
  const out: Series = Array(x.length).fill(null);
  if (n < 1) return out;
  for (let i = n - 1; i < x.length; i++) {
    const w: number[] = [];
    for (let j = i - n + 1; j <= i; j++) {
      const v = at(x, j);
      if (v === null) break;
      w.push(v);
    }
    if (w.length === n) out[i] = f(w);
  }
  return out;
}

export const sma = (x: ArrayLike<number | null>, n: number): Series => rolling(x, n, (w) => w.reduce((a, b) => a + b, 0) / n);
export const highest = (x: ArrayLike<number | null>, n: number): Series => rolling(x, n, (w) => Math.max(...w));
export const lowest = (x: ArrayLike<number | null>, n: number): Series => rolling(x, n, (w) => Math.min(...w));

/** Population standard deviation (what TradingView's `ta.stdev` and Bollinger Bands use). */
export const stdev = (x: ArrayLike<number | null>, n: number): Series =>
  rolling(x, n, (w) => {
    const m = w.reduce((a, b) => a + b, 0) / n;
    return Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n);
  });

/** Value at the last point of the least-squares line fitted to the last `n` values (Pine `linreg(src, n, 0)`). */
export const linregEnd = (x: ArrayLike<number | null>, n: number): Series =>
  rolling(x, n, (w) => {
    const mx = (n - 1) / 2;
    const my = w.reduce((a, b) => a + b, 0) / n;
    let sxy = 0;
    let sxx = 0;
    w.forEach((y, k) => {
      sxy += (k - mx) * (y - my);
      sxx += (k - mx) ** 2;
    });
    const slope = sxx === 0 ? 0 : sxy / sxx;
    return my + slope * (n - 1 - mx);
  });

/** Recursive smoothing seeded with the SMA of the first `n` consecutive finite values. `alpha` = 2/(n+1) for EMA, 1/n for Wilder. */
function recursive(x: ArrayLike<number | null>, n: number, alpha: number): Series {
  const out: Series = Array(x.length).fill(null);
  let state: number | null = null;
  let buf: number[] = [];
  for (let i = 0; i < x.length; i++) {
    const v = at(x, i);
    if (state === null) {
      if (v === null) {
        buf = [];
        continue;
      }
      buf.push(v);
      if (buf.length === n) {
        state = buf.reduce((a, b) => a + b, 0) / n;
        out[i] = state;
      }
    } else if (v !== null) {
      state = state + alpha * (v - state);
      out[i] = state;
    }
  }
  return out;
}

export const ema = (x: ArrayLike<number | null>, n: number): Series => recursive(x, n, 2 / (n + 1));
/** Wilder's smoothing (RMA), alpha = 1/n: the one behind ATR and RSI. */
export const rma = (x: ArrayLike<number | null>, n: number): Series => recursive(x, n, 1 / n);

export const hlc3 = (b: Bar[]): Series => b.map((x) => (ok(x.h) && ok(x.l) && ok(x.c) ? (x.h + x.l + x.c) / 3 : null));

/** True range. The first bar has no previous close: with `firstAsRange` it is high - low (Pine `tr`), otherwise null (Wilder ATR). */
export function trueRange(b: Bar[], firstAsRange = true): Series {
  const closes = b.map((p) => p.c);
  return b.map((x, i) => {
    if (!ok(x.h) || !ok(x.l)) return null;
    const prev = at(closes, i - 1);
    if (prev === null) return i === 0 && firstAsRange ? x.h - x.l : null;
    return Math.max(x.h - x.l, Math.abs(x.h - prev), Math.abs(x.l - prev));
  });
}

/** Wilder ATR: TR from the second bar, seeded with the mean of the first `n` TRs (same convention as `lib/indicators.ts`). */
export const atr = (b: Bar[], n = 14): Series => rma(trueRange(b, false), n);

/** Wilder RSI. Only gains -> 100, flat -> 50. */
export function rsi(c: ArrayLike<number | null>, n = 14): Series {
  const gain: Series = [];
  const loss: Series = [];
  for (let i = 0; i < c.length; i++) {
    const cur = at(c, i);
    const prev = at(c, i - 1);
    if (cur === null || prev === null) {
      gain.push(null);
      loss.push(null);
    } else {
      gain.push(Math.max(0, cur - prev));
      loss.push(Math.max(0, prev - cur));
    }
  }
  const g = rma(gain, n);
  const l = rma(loss, n);
  return g.map((gi, i) => {
    const li = l[i] ?? null;
    if (gi === null || li === null) return null;
    if (li === 0) return gi > 0 ? 100 : 50;
    return 100 - 100 / (1 + gi / li);
  });
}

export type Slope = "up" | "down" | "flat" | null;
/** Direction of a series against its previous value (colour of a moving average by slope). */
export const slopeOf = (s: Series): Slope[] =>
  s.map((v, i) => {
    const p = i > 0 ? s[i - 1] : null;
    if (!ok(v) || !ok(p)) return null;
    return v > p ? "up" : v < p ? "down" : "flat";
  });

/** Percentile rank (0-100) of the last non-null value among the previous `lookback` non-null values. */
export function percentileRank(s: Series, lookback: number): number | null {
  const vals = s.filter(ok);
  if (vals.length < 2) return null;
  const last = vals[vals.length - 1] as number;
  const window = vals.slice(-lookback);
  return (window.filter((x) => x <= last).length / window.length) * 100;
}

/** Pivot at i: STRICTLY the extreme of the window [i - left, i + right] (ties are not pivots). It is only known `right` bars later, so a pivot confirmed
 * at bar i + right never uses anything after that bar. Non-finite values disqualify the window. */
export function pivotIndexes(x: Series, kind: "low" | "high", left: number, right: number): number[] {
  const out: number[] = [];
  for (let i = left; i < x.length - right; i++) {
    const v = x[i];
    if (!ok(v)) continue;
    let isPivot = true;
    for (let j = i - left; j <= i + right && isPivot; j++) {
      if (j === i) continue;
      const w = x[j];
      if (!ok(w) || (kind === "low" ? w <= v : w >= v)) isPivot = false;
    }
    if (isPivot) out.push(i);
  }
  return out;
}
