import type { Tf } from "../timeframes";
import { ok, type Series } from "./core";

// Shared helpers of the "quantitative" indicators of block C (ADR-0018). Display only. Pure and point-in-time: the value at bar t only reads bars <= t.

/** Position (0-100) of `x[i]` among the valid values of the trailing window `[i - window + 1, i]` (share of values <= it). Null when `x[i]` is missing or the window
 * holds fewer than `minValid` valid values. Only the past and the bar itself are read. */
export function rollingRank(x: Series, window: number, minValid: number): Series {
  return x.map((v, i) => {
    if (!ok(v)) return null;
    let n = 0;
    let le = 0;
    for (let j = Math.max(0, i - window + 1); j <= i; j++) {
      const w = x[j];
      if (!ok(w)) continue;
      n++;
      if (w <= v) le++;
    }
    return n >= minValid ? (le / n) * 100 : null;
  });
}

/** Positive finite price check: every price used in a logarithm must pass it. */
export const pos = (x: unknown): x is number => ok(x) && x > 0;

/** Periods per year for annualising a volatility of `tf` bars. Daily or longer: the exchange calendar (252 equity days, 365 crypto days, 52 weeks, 12 months,
 * 4 quarters). Intraday: days per year x bars per day (regular session for stocks). */
export function periodsPerYear(kind: "stock" | "crypto", tf: Tf): number {
  const days = kind === "crypto" ? 365 : 252;
  switch (tf) {
    case "1d":
      return days;
    case "1w":
      return 52;
    case "1M":
      return 12;
    case "3M":
      return 4;
    default:
      return days * barsPerDay(kind, tf);
  }
}

const STOCK_BARS_PER_SESSION: Record<string, number> = { "5m": 78, "15m": 26, "1h": 7, "4h": 2 };
const CRYPTO_BARS_PER_DAY: Record<string, number> = { "5m": 288, "15m": 96, "1h": 24, "4h": 6 };

/** Bars per trading session (stocks, regular hours: 09:30-16:00 ET) or per day (crypto) of an intraday timeframe. */
export const barsPerDay = (kind: "stock" | "crypto", tf: Tf): number => (kind === "crypto" ? CRYPTO_BARS_PER_DAY : STOCK_BARS_PER_SESSION)[tf] ?? 1;

/** Known index / sector ETFs (everything else is treated as a single stock): broad indices, semiconductors and the SPDR sector funds (XL*). */
export const INDEX_ETFS: readonly string[] = ["SPY", "QQQ", "SMH", "IWM", "DIA", "VTI", "VOO", "XLB", "XLC", "XLE", "XLF", "XLI", "XLK", "XLP", "XLRE", "XLU", "XLV", "XLY"];
export const isIndexEtf = (symbol: string): boolean => INDEX_ETFS.includes(symbol);

export const sampleVariance = (w: number[]): number => {
  const m = w.reduce((a, b) => a + b, 0) / w.length;
  return w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1);
};

/** The two timeframes of the equity layer (block D): rolling windows are expressed in bars of that timeframe. */
export type QuantTf = "1d" | "1w";
/** Rolling z-score window and minimum number of valid values: 63 / 21 daily bars, 26 / 12 weekly bars. */
export const Z_WINDOWS: Record<QuantTf, { window: number; min: number }> = { "1d": { window: 63, min: 21 }, "1w": { window: 26, min: 12 } };
export const zWindowFor = (tf: string): { window: number; min: number } => Z_WINDOWS[tf === "1w" ? "1w" : "1d"];

/** Causal rolling z-score of `x[i]` against the trailing window `[i - window + 1, i]` (the bar itself included, like the ILLIQ z-score). Null when `x[i]` is missing, when the
 * window holds fewer than `minValid` valid values, or when the sample standard deviation (n - 1) is below `minSd`. Only the past and the bar itself are read. */
export function rollingZ(x: Series, window: number, minValid: number, minSd = 1e-8): Series {
  return x.map((v, i) => {
    if (!ok(v)) return null;
    const w: number[] = [];
    for (let j = Math.max(0, i - window + 1); j <= i; j++) {
      const y = x[j];
      if (ok(y)) w.push(y);
    }
    if (w.length < minValid || w.length < 2) return null;
    const m = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(sampleVariance(w));
    return sd >= minSd ? (v - m) / sd : null;
  });
}
