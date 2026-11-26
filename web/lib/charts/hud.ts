import { atr, ok, sma } from "./indicators/core";
import type { VolRegime } from "./indicators/vol-regime";
import type { Bar } from "./types";

// Compact risk HUD (ADR-0018). Display only: a reading aid, never a rule or an order. Pure.

export type HudLevel = { id: "sma50" | "sma200" | "avwap"; label: string; price: number | null; /** (close - level) / level * 100: positive = price above. */ pct: number | null; /** (close - level) / ATR(14). */ atrMult: number | null };
export type RiskHud = {
  close: number;
  atr: { abs: number; pct: number } | null;
  /** close -/+ mult x ATR for 1.5x and 2.0x. */
  ranges: { mult: number; lo: number; hi: number }[];
  levels: HudLevel[];
  /** Annualised range volatility (YZ on 1D or longer, GK intraday) and its rolling percentile; null while warming up. */
  vol: { estimator: "YZ" | "GK"; annualPct: number; percentile: number | null } | null;
};

export const HUD_ATR_MULTS = [1.5, 2] as const;

/** Reads the last bar of `bars`: ATR(14) in $ and %, the 1.5x and 2.0x ATR ranges around the close, and the distance to SMA 50, SMA 200 and the most
 * recent anchored VWAP (`avwapLast`; null when none is anchored). Anything without enough bars (or not anchored) is null, shown as an em dash. */
export function riskHud(bars: Bar[], avwapLast: number | null, volReg: VolRegime | null = null): RiskHud | null {
  const last = bars[bars.length - 1];
  if (!last || !ok(last.c) || last.c <= 0) return null;
  const closes = bars.map((b) => b.c);
  const a = atr(bars, 14).at(-1) ?? null;
  const atrv = ok(a) && a > 0 ? a : null;
  const level = (id: HudLevel["id"], label: string, price: number | null): HudLevel => ({
    id,
    label,
    price: ok(price) ? price : null,
    pct: ok(price) && price > 0 ? ((last.c - price) / price) * 100 : null,
    atrMult: ok(price) && atrv ? (last.c - price) / atrv : null,
  });
  const volNow = volReg?.values.at(-1) ?? null;
  const pctNow = volReg?.pct.at(-1) ?? null;
  return {
    close: last.c,
    vol: volReg && ok(volNow) ? { estimator: volReg.estimator, annualPct: volNow * 100, percentile: ok(pctNow) ? pctNow : null } : null,
    atr: atrv ? { abs: atrv, pct: (atrv / last.c) * 100 } : null,
    ranges: atrv ? HUD_ATR_MULTS.map((mult) => ({ mult, lo: last.c - mult * atrv, hi: last.c + mult * atrv })) : [],
    levels: [level("sma50", "SMA 50", sma(closes, 50).at(-1) ?? null), level("sma200", "SMA 200", sma(closes, 200).at(-1) ?? null), level("avwap", "Último AVWAP", avwapLast)],
  };
}
