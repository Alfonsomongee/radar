// Contracts of the equity signal engine (block D2 of ADR-0018). A DESCRIPTIVE, point-in-time technical layer for US stocks and ETFs on 1W / 1D, long-only.
// It places no orders, it is not part of the pipeline's strategy and it never reads or writes `signals` / `signal_events` (the Radar overlay is read-only context).

export type AssetProfile = "INDEX_ETF" | "SINGLE_STOCK";
export type SignalTimeframe = "1W" | "1D";
export type PositionMode = "FLAT" | "INVESTED" | "REDUCED";
export type EquitySignalState = "BUY_TREND" | "ACCUMULATE" | "HOLD" | "TRIM" | "RISK_OFF" | "WAIT_VETO";
export type SignalVetoFlag =
  | "VOL_EXTREME"
  | "LIQUIDITY_STRESS"
  | "MICROSTRUCTURE_TUG"
  | "CRASH_REBOUND"
  | "LOTTERY_OVERHEATED"
  | "IDIO_VOL_SPIKE"
  | "TURNOVER_EXTREME"
  | "HIGH_TURNOVER_SELLOFF"
  | "HIGH_TURNOVER_DISTRIBUTION"
  | "WEEKLY_BEAR_VETO";

/** Everything the rules read at one bar. Each value is computed from bars <= that bar. `null` = warming up / not computable. Percentiles are FRACTIONS in [0, 1]. */
export type SignalFeatures = {
  time: number;
  close: number | null;
  prevClose: number | null;
  low: number | null;
  sma20: number | null;
  ema21: number | null;
  sma50: number | null;
  sma200: number | null;
  prevSma50: number | null;
  prevSma200: number | null;
  atr14: number | null;
  /** Annualised Yang-Zhang volatility (fraction) and its rolling percentile in [0, 1]. */
  yzAnn: number | null;
  yzPct: number | null;
  /** Signed TSMOM z-score. */
  tsmomTrendZ: number | null;
  /** Residual momentum against the benchmark (null without a benchmark). */
  resMomZ: number | null;
  ivolRatio: number | null;
  /** Dollar-volume innovation and the turnover alert. */
  eta: number | null;
  highTurnoverAlert: boolean | null;
  /** Short-horizon extension z (positive = pullback). */
  shortExtZ: number | null;
  amihudZ: number | null;
  arSpreadZ: number | null;
  tugZ: number | null;
  gapFadeExtreme: boolean;
  /** MAX(m) lottery percentile in [0, 1]. */
  maxReturnPct: number | null;
  bearReboundPrecondition: boolean | null;
  /** Upper edge of the support band (the higher of SMA 20 and EMA 21) at this bar and at the previous one. */
  supportHigh: number | null;
  prevSupportHigh: number | null;
};

/** Hysteresis memory of the three votes of the 1W index-ETF consensus (1 = bullish, 0 = bearish). */
export type Votes = { vMa: 0 | 1; vTsmom: 0 | 1; vStruct: 0 | 1 };

/** What the machine carries from one bar to the next. */
export type EngineMemory = {
  positionMode: PositionMode;
  /** Trailing stop inherited by the NEXT bar (null while flat). */
  trailingStop: number | null;
  /** Bars elapsed at the END of the previous bar since the last executed action (BUY, ACCUMULATE, TRIM or an exit): 0 on the bar that executed it. Infinity before the first one. */
  barsSinceAction: number;
  votes: Votes;
};

export type SignalBar = {
  time: number;
  /** false while the features the timeframe needs are still warming up: the state is HOLD, nothing changes and no marker is drawn. */
  ready: boolean;
  state: EquitySignalState;
  prevPositionMode: PositionMode;
  positionMode: PositionMode;
  vetos: SignalVetoFlag[];
  /** Number of bullish votes (1W index-ETF consensus only). */
  voteSum: number | null;
  /** The trailing stop in force AFTER this bar (the one the next bar is checked against); null while flat. */
  trailingStop: number | null;
  hardStopBreached: boolean;
  /** clamp(targetVol / max(yzAnn, 0.08), 0.25, 1) and the weight implied by the position mode. A volatility budget in [0, 1], not an order size. */
  baseVolWeight: number | null;
  indicativeWeight: number;
};

export const POSITION_AFTER: Record<EquitySignalState, PositionMode | null> = { BUY_TREND: "INVESTED", ACCUMULATE: "INVESTED", TRIM: "REDUCED", RISK_OFF: "FLAT", HOLD: null, WAIT_VETO: null };
