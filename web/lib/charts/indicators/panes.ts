import { etParts } from "../session";
import type { Bar } from "../types";
import { atr, ema, highest, hlc3, linregEnd, lowest, ok, pivotIndexes, rsi, type Series, sma, stdev, trueRange } from "./core";

// Lower-pane indicators (block A of ADR-0018).

// ---- CVD (cumulative volume delta) ----

export type CvdReset = "session" | "week" | "month" | "continuous";
/** `ET`: intraday stock bars (the exchange date is read in New York). `UTC`: crypto, and daily-or-longer stock bars (stamped at the exchange date's UTC midnight). */
export type CvdZone = "ET" | "UTC";

function resetKey(t: number, reset: CvdReset, zone: CvdZone): string {
  if (reset === "continuous") return "all";
  const date = zone === "ET" ? etParts(t).date : new Date(t * 1000).toISOString().slice(0, 10);
  if (reset === "session") return date;
  if (reset === "month") return date.slice(0, 7);
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10); // Monday of the ISO week
}

/** Volume delta of one bar. Real when Binance gave the taker-buy volume: buy - sell = 2*tb - v. Otherwise estimated from where the
 * close sits in the range: v * ((c - l) - (h - c)) / (h - l); a flat bar (h = l) or zero volume contributes 0. */
export function barDelta(b: Bar, real: boolean): number | null {
  if (!ok(b.v) || !ok(b.h) || !ok(b.l) || !ok(b.c)) return null;
  if (real) return ok(b.tb) ? 2 * b.tb - b.v : null;
  return b.h > b.l ? (b.v * (2 * b.c - b.h - b.l)) / (b.h - b.l) : 0;
}

/** Cumulative delta with a configurable reset. `estimated` = the series is the range-based approximation (label it `CVD (Est.)`). */
export function cvd(bars: Bar[], { reset = "continuous", zone = "UTC" }: { reset?: CvdReset; zone?: CvdZone } = {}): { values: Series; estimated: boolean } {
  const real = bars.length > 0 && bars.every((b) => ok(b.tb));
  const values: Series = [];
  let key = "";
  let acc = 0;
  for (const b of bars) {
    const k = resetKey(b.t, reset, zone);
    if (k !== key) {
      key = k;
      acc = 0;
    }
    const d = barDelta(b, real);
    if (d === null) {
      values.push(null);
      continue;
    }
    acc += d;
    values.push(acc);
  }
  return { values, estimated: !real };
}

// ---- RVOL ----

export const RVOL_ALERT = 1.5;
export const RVOL_CLIMAX = 2.5;
export type RvolLevel = "normal" | "alto" | "clímax";

/** Relative volume: volume / mean volume of the previous `n` bars (the current bar is excluded so a spike does not dilute itself). Null when the average is 0. */
export function rvol(bars: Bar[], n = 20): Series {
  const prev = sma(
    bars.map((b) => b.v),
    n,
  );
  return bars.map((b, i) => {
    const avg = i > 0 ? prev[i - 1] : null;
    return ok(avg) && avg > 0 && ok(b.v) ? b.v / avg : null;
  });
}

export const rvolLevel = (x: number | null): RvolLevel | null => (x === null ? null : x > RVOL_CLIMAX ? "clímax" : x > RVOL_ALERT ? "alto" : "normal");

// ---- Alignment with another series ----

/** For each bar, the last benchmark bar whose period key is <= the bar's (as-of join: a Sunday crypto bar uses Friday's SPY). */
export function asOfAlign(bars: Bar[], other: Bar[], keyOf: (t: number) => number): (Bar | null)[] {
  const o = [...other].sort((a, b) => keyOf(a.t) - keyOf(b.t));
  let j = -1;
  return bars.map((b) => {
    const k = keyOf(b.t);
    while (j + 1 < o.length && keyOf((o[j + 1] as Bar).t) <= k) j++;
    return j >= 0 ? (o[j] as Bar) : null;
  });
}

/** Mansfield relative strength: (RS / SMA(RS, n) - 1) * 100 with RS = close / benchmark close. `n` = 52 (weeks on the weekly chart; on other
 * timeframes it is simply 52 bars). */
export function mansfield(bars: Bar[], bench: Bar[], keyOf: (t: number) => number, n = 52): Series {
  const aligned = asOfAlign(bars, bench, keyOf);
  const rs: Series = bars.map((b, i) => {
    const m = aligned[i];
    return m && ok(m.c) && m.c > 0 && ok(b.c) ? b.c / m.c : null;
  });
  const avg = sma(rs, n);
  return rs.map((r, i) => (ok(r) && ok(avg[i]) && (avg[i] as number) !== 0 ? (r / (avg[i] as number) - 1) * 100 : null));
}

/** Coinbase premium (%): (Coinbase close - Binance close) / Binance close * 100 on bars with the same period key. It compares USD with USDT: an approximation. */
export function premiumIndex(binance: Bar[], coinbase: Bar[], keyOf: (t: number) => number): Series {
  const cb = new Map(coinbase.map((b) => [keyOf(b.t), b.c]));
  return binance.map((b) => {
    const c = cb.get(keyOf(b.t));
    return ok(c) && ok(b.c) && b.c > 0 ? ((c - b.c) / b.c) * 100 : null;
  });
}

// ---- Squeeze Momentum (LazyBear) ----

export type SqueezeColor = "lime" | "green" | "red" | "maroon";
export type SqueezeState = "on" | "off" | "none";
export type Squeeze = { val: Series; color: (SqueezeColor | null)[]; state: (SqueezeState | null)[] };

/** Squeeze Momentum: Bollinger Bands (20, 2) inside Keltner Channels (20, 1.5 x mean true range) = squeeze on. Momentum = linear regression of
 * close minus the mean of (donchian midline, SMA). Four colours: above zero rising/falling, below zero falling/rising. */
export function squeezeMomentum(b: Bar[], { length = 20, bbMult = 2, kcMult = 1.5 } = {}): Squeeze {
  const c = b.map((x) => x.c);
  const ma = sma(c, length);
  const sd = stdev(c, length);
  const range = sma(trueRange(b, true), length);
  const hi = highest(b.map((x) => x.h), length);
  const lo = lowest(b.map((x) => x.l), length);
  const state: Squeeze["state"] = b.map((_, i) => {
    const [m, s, r] = [ma[i], sd[i], range[i]];
    if (!ok(m) || !ok(s) || !ok(r)) return null;
    const [bu, bl, ku, kl] = [m + bbMult * s, m - bbMult * s, m + kcMult * r, m - kcMult * r];
    return bl > kl && bu < ku ? "on" : bl < kl && bu > ku ? "off" : "none";
  });
  const src: Series = b.map((x, i) => (ok(x.c) && ok(hi[i]) && ok(lo[i]) && ok(ma[i]) ? x.c - (((hi[i] as number) + (lo[i] as number)) / 2 + (ma[i] as number)) / 2 : null));
  const val = linregEnd(src, length);
  const color = val.map((v, i): SqueezeColor | null => {
    if (!ok(v)) return null;
    const p = i > 0 && ok(val[i - 1]) ? (val[i - 1] as number) : 0; // Pine nz(val[1])
    return v > 0 ? (v > p ? "lime" : "green") : v < p ? "red" : "maroon";
  });
  return { val, color, state };
}

// ---- WaveTrend + Money Flow (Cipher B style) ----

export type WaveTrend = { wt1: Series; wt2: Series; hist: Series; cross: ("up" | "down" | null)[] };

/** WaveTrend (LazyBear): ap = hlc3; esa = EMA(ap, n1); d = EMA(|ap - esa|, n1); ci = (ap - esa) / (0.015 d); wt1 = EMA(ci, n2); wt2 = SMA(wt1, 4).
 * It only uses the bars of its own timeframe (no lower-timeframe request), so it behaves the same on 1M and 3M; it is null until warmed up
 * (about n1 + n1 + n2 + 3 bars). A flat bar series (d = 0) gives ci = 0. */
export function waveTrend(b: Bar[], { n1 = 9, n2 = 21, signal = 4 } = {}): WaveTrend {
  const ap = hlc3(b);
  const esa = ema(ap, n1);
  const d = ema(
    ap.map((x, i) => (ok(x) && ok(esa[i]) ? Math.abs(x - (esa[i] as number)) : null)),
    n1,
  );
  const ci: Series = ap.map((x, i) => {
    if (!ok(x) || !ok(esa[i]) || !ok(d[i])) return null;
    const num = x - (esa[i] as number);
    const den = 0.015 * (d[i] as number);
    return den === 0 ? 0 : num / den;
  });
  const wt1 = ema(ci, n2);
  const wt2 = sma(wt1, signal);
  const hist: Series = wt1.map((v, i) => (ok(v) && ok(wt2[i]) ? v - (wt2[i] as number) : null));
  const cross = hist.map((h, i): "up" | "down" | null => {
    const p = i > 0 ? hist[i - 1] : null;
    if (!ok(h) || !ok(p)) return null;
    return p <= 0 && h > 0 ? "up" : p >= 0 && h < 0 ? "down" : null;
  });
  return { wt1, wt2, hist, cross };
}

/** Money flow of Cipher B: SMA(((close - open) / (high - low)) * mult, period). A flat bar contributes 0. */
export function moneyFlow(b: Bar[], period = 60, mult = 150): Series {
  const x: Series = b.map((k) => (ok(k.o) && ok(k.c) && ok(k.h) && ok(k.l) ? (k.h > k.l ? ((k.c - k.o) / (k.h - k.l)) * mult : 0) : null));
  return sma(x, period);
}

// ---- RSI + MA + regular divergences ----

export type Divergence = { kind: "bullish" | "bearish"; fromIndex: number; toIndex: number; confirmedIndex: number };
export type RsiPane = { rsi: Series; ma: Series; divergences: Divergence[] };

/** RSI (14) with its SMA and REGULAR divergences between consecutive pivots at most `maxGap` bars apart: bullish = lower price low with a higher RSI
 * low; bearish = higher price high with a lower RSI high. Pivots use `left`/`right` bars (5/5). */
export function rsiPane(b: Bar[], { period = 14, maPeriod = 14, left = 5, right = 5, maxGap = 60 } = {}): RsiPane {
  const r = rsi(b.map((x) => x.c), period);
  const divergences: Divergence[] = [];
  const scan = (kind: "low" | "high") => {
    const px = pivotIndexes(b.map((x) => (kind === "low" ? x.l : x.h)), kind, left, right);
    for (let k = 1; k < px.length; k++) {
      const a = px[k - 1] as number;
      const z = px[k] as number;
      const [ra, rz] = [r[a], r[z]];
      if (z - a > maxGap || !ok(ra) || !ok(rz)) continue;
      const [pa, pz] = kind === "low" ? [(b[a] as Bar).l, (b[z] as Bar).l] : [(b[a] as Bar).h, (b[z] as Bar).h];
      if (kind === "low" ? pz < pa && rz > ra : pz > pa && rz < ra) divergences.push({ kind: kind === "low" ? "bullish" : "bearish", fromIndex: a, toIndex: z, confirmedIndex: z + right });
    }
  };
  scan("low");
  scan("high");
  divergences.sort((x, y) => x.toIndex - y.toIndex);
  return { rsi: r, ma: sma(r, maPeriod), divergences };
}

// ---- ATR pane ----

/** ATR(14) in price units and as a percentage of the close. */
export function atrPane(b: Bar[], period = 14): { abs: Series; pct: Series } {
  const abs = atr(b, period);
  return { abs, pct: abs.map((a, i) => (ok(a) && ok((b[i] as Bar).c) && (b[i] as Bar).c > 0 ? (a / (b[i] as Bar).c) * 100 : null)) };
}
