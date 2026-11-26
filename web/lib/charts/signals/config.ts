import type { AssetProfile, SignalTimeframe } from "./types";

// Parameters of the equity signal engine (block D2 of ADR-0018). Every number the rules use that is NOT a literal of the rule text lives here, so a test can pin it.

export type EngineConfig = {
  /** Half-width of the dead band around the 50-bar (1W) / 200-bar (1D) average, as a fraction. */
  maDeadbandPct: number;
  /** Bars that must pass after an executed action before the next BUY / ACCUMULATE / TRIM. Breaking the stop skips it. */
  cooldownBars: number;
  /** ATR(14) multiple of the trailing stop. */
  atrMult: number;
  /** Annual volatility the indicative weight is scaled to. */
  targetVol: number;
};

export const ENGINE_CONFIG: Record<SignalTimeframe, Record<AssetProfile, EngineConfig>> = {
  "1W": {
    INDEX_ETF: { maDeadbandPct: 0.015, cooldownBars: 2, atrMult: 2.0, targetVol: 0.15 },
    SINGLE_STOCK: { maDeadbandPct: 0.025, cooldownBars: 2, atrMult: 2.5, targetVol: 0.35 },
  },
  "1D": {
    INDEX_ETF: { maDeadbandPct: 0.015, cooldownBars: 5, atrMult: 2.5, targetVol: 0.15 },
    SINGLE_STOCK: { maDeadbandPct: 0.03, cooldownBars: 5, atrMult: 3.0, targetVol: 0.35 },
  },
};

/** Floor of the annual volatility in the budget (a calm market never asks for more than the cap) and the bounds of the base weight. */
export const VOL_FLOOR = 0.08;
export const BASE_WEIGHT_MIN = 0.25;
export const BASE_WEIGHT_MAX = 1;

/** Veto thresholds. Percentiles are fractions in [0, 1]. */
export const VETO = {
  volExtremePct: 0.9,
  crashReboundVolPct: 0.8,
  liquidityZ: 2.5,
  tugZ: 2.5,
  lotteryPct: 0.9,
  ivolRatio: 1.8,
  turnoverExtremeExtZ: -2.0,
} as const;

/** Alignment matrix: share of the volatility budget each aligned action carries. */
export const ALIGN_WEIGHT = { full: 1.0, scaled: 0.75, reduced: 0.5, trim: 0.5 } as const;
