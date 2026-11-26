import type { Tf } from "../timeframes";
import type { Bar } from "../types";
import { ok, type Series } from "./core";
import { pos } from "./quant-common";

// Donchian channel and proximity to the high (block C of ADR-0018). Display only.

export type Donchian = {
  n: number;
  /** Channel over the N PREVIOUS bars [t-N, t-1]: the current bar is never part of its own channel, so a breakout is a fact about the past. */
  upper: Series;
  lower: Series;
  mid: Series;
  /** +1 close above the upper band, -1 close below the lower band, 0 inside. */
  breakout: (-1 | 0 | 1 | null)[];
  /** George-Hwang style proximity: C_t / max(H) over [t-N+1, t], in (0, 1]; 1 = at the N-bar high. */
  gh: Series;
};

/** Default window by market and timeframe: 252 daily bars (52 weeks) and 52 weekly bars for stocks, 20 bars for crypto and for short timeframes; monthly and quarterly use a year. */
export function donchianDefaultN(kind: "stock" | "crypto", tf: Tf): number {
  if (kind === "crypto") return 20;
  switch (tf) {
    case "1d":
      return 252;
    case "1w":
      return 52;
    case "1M":
      return 12;
    case "3M":
      return 4;
    default:
      return 20;
  }
}

export function donchian(bars: Bar[], n: number): Donchian {
  const len = bars.length;
  const mk = (): Series => Array(len).fill(null);
  const out: Donchian = { n, upper: mk(), lower: mk(), mid: mk(), breakout: Array(len).fill(null), gh: mk() };
  if (n < 1) return out;
  for (let t = 0; t < len; t++) {
    const b = bars[t] as Bar;
    if (t >= n) {
      let hi = Number.NEGATIVE_INFINITY;
      let lo = Number.POSITIVE_INFINITY;
      let valid = true;
      for (let i = t - n; i < t; i++) {
        const p = bars[i] as Bar;
        if (!ok(p.h) || !ok(p.l)) {
          valid = false;
          break;
        }
        hi = Math.max(hi, p.h);
        lo = Math.min(lo, p.l);
      }
      if (valid) {
        out.upper[t] = hi;
        out.lower[t] = lo;
        out.mid[t] = (hi + lo) / 2;
        if (ok(b.c)) out.breakout[t] = b.c > hi ? 1 : b.c < lo ? -1 : 0;
      }
    }
    if (t >= n - 1 && pos(b.c)) {
      let hi = Number.NEGATIVE_INFINITY;
      let valid = true;
      for (let i = t - n + 1; i <= t; i++) {
        const h = (bars[i] as Bar).h;
        if (!pos(h)) {
          valid = false;
          break;
        }
        hi = Math.max(hi, h);
      }
      if (valid) out.gh[t] = Math.min(1, b.c / hi);
    }
  }
  return out;
}
