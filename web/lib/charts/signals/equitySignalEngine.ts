import { ok } from "../indicators/core";
import { isIndexEtf } from "../indicators/quant-common";
import type { Bar } from "../types";
import { BASE_WEIGHT_MAX, BASE_WEIGHT_MIN, ENGINE_CONFIG, VETO, VOL_FLOOR } from "./config";
import { buildSignalFeatures } from "./features";
import { type AssetProfile, type EngineMemory, type EquitySignalState, POSITION_AFTER, type PositionMode, type SignalBar, type SignalFeatures, type SignalTimeframe, type SignalVetoFlag, type Votes } from "./types";

// Long-only state machine of the equity signal layer (block D2 of ADR-0018). PURE and POINT-IN-TIME: the state at bar t is a function of the features of bars <= t and of the
// memory left by bar t - 1. Descriptive technical context for US stocks and ETFs on 1W / 1D; it places no orders and is not part of the pipeline's strategy.

export const assetProfileOf = (symbol: string): AssetProfile => (isIndexEtf(symbol) ? "INDEX_ETF" : "SINGLE_STOCK");

export const INITIAL_MEMORY: EngineMemory = { positionMode: "FLAT", trailingStop: null, barsSinceAction: Number.POSITIVE_INFINITY, votes: { vMa: 0, vTsmom: 0, vStruct: 0 } };

// ---- null-safe comparisons: any missing operand makes the comparison false ----
const gt = (a: number | null, b: number | null): boolean => a !== null && b !== null && a > b;
const ge = (a: number | null, b: number | null): boolean => a !== null && b !== null && a >= b;
const lt = (a: number | null, b: number | null): boolean => a !== null && b !== null && a < b;
const le = (a: number | null, b: number | null): boolean => a !== null && b !== null && a <= b;
const mul = (a: number | null, k: number): number | null => (a === null ? null : a * k);
const between = (x: number | null, lo: number, hi: number): boolean => x !== null && x >= lo && x <= hi;

/** Features the rules cannot work without; while any is missing the bar is "not ready": HOLD, memory untouched, no marker. */
const REQUIRED: Record<SignalTimeframe, (keyof SignalFeatures)[]> = {
  "1W": ["close", "atr14", "yzAnn", "sma50", "ema21", "tsmomTrendZ"],
  "1D": ["close", "prevClose", "atr14", "yzAnn", "sma50", "sma200", "prevSma50", "prevSma200", "supportHigh", "prevSupportHigh"],
};
export const isReady = (f: SignalFeatures, tf: SignalTimeframe): boolean => REQUIRED[tf].every((k) => ok(f[k]));

/** Non-directional vetoes: they block NEW entries (and, where stated, ask to reduce). Fixed order. */
export function collectVetos(f: SignalFeatures, tf: SignalTimeframe, profile: AssetProfile): SignalVetoFlag[] {
  const v: SignalVetoFlag[] = [];
  if (ge(f.yzPct, VETO.volExtremePct)) v.push("VOL_EXTREME");
  if (ge(f.amihudZ, VETO.liquidityZ) || ge(f.arSpreadZ, VETO.liquidityZ)) v.push("LIQUIDITY_STRESS");
  if ((f.tugZ !== null && Math.abs(f.tugZ) >= VETO.tugZ) || f.gapFadeExtreme) v.push("MICROSTRUCTURE_TUG");
  if (f.bearReboundPrecondition === true && ge(f.yzPct, VETO.crashReboundVolPct) && (tf === "1W" || lt(f.close, f.sma200))) v.push("CRASH_REBOUND");
  if (profile === "SINGLE_STOCK") {
    if (ge(f.maxReturnPct, VETO.lotteryPct)) v.push("LOTTERY_OVERHEATED");
    if (ge(f.ivolRatio, VETO.ivolRatio)) v.push("IDIO_VOL_SPIKE");
    if (tf === "1W" && f.highTurnoverAlert === true && lt(f.close, f.ema21)) v.push("HIGH_TURNOVER_DISTRIBUTION");
    if (tf === "1D" && f.highTurnoverAlert === true && (lt(f.close, f.prevClose) || le(f.shortExtZ, VETO.turnoverExtremeExtZ))) v.push("TURNOVER_EXTREME");
  } else if (tf === "1D" && f.highTurnoverAlert === true && lt(f.close, f.prevClose)) {
    v.push("HIGH_TURNOVER_SELLOFF");
  }
  return v;
}

/** Hysteresis memory of the three 1W index-ETF votes: a vote only changes when its own bullish or bearish condition is met; in between it keeps its previous value. */
export function updateVotes(prev: Votes, f: SignalFeatures, db: number): Votes {
  const keep = (cur: 0 | 1, bull: boolean, bear: boolean): 0 | 1 => (bull ? 1 : bear ? 0 : cur);
  return {
    vMa: keep(prev.vMa, gt(f.close, mul(f.sma50, 1 + db)), lt(f.close, mul(f.sma50, 1 - db))),
    vTsmom: keep(prev.vTsmom, gt(f.tsmomTrendZ, 0.25), lt(f.tsmomTrendZ, -0.25)),
    vStruct: keep(prev.vStruct, gt(f.ema21, f.sma50) && ge(f.close, mul(f.ema21, 0.99)), lt(f.ema21, mul(f.sma50, 0.99)) || lt(f.close, mul(f.ema21, 0.97))),
  };
}

type Ctx = { f: SignalFeatures; tf: SignalTimeframe; profile: AssetProfile; db: number; pm: PositionMode; vetos: SignalVetoFlag[]; hardStop: boolean; voteSum: number | null };
/** What a rule set says. `accBase` / `buyBase` exclude the cooldown and the vetoes, which the caller applies (so WAIT_VETO can tell "would enter but for a veto"). */
type Conds = { riskOff: boolean; trim: boolean; accBase: boolean; buyBase: boolean };

function rules1wEtf({ f, db, pm, vetos, hardStop, voteSum }: Ctx): Conds {
  const votes = voteSum ?? 0;
  return {
    riskOff: votes === 0 || hardStop,
    buyBase: pm !== "INVESTED" && votes >= 2 && gt(f.close, mul(f.sma50, 1 + db)),
    accBase: pm === "INVESTED" && votes >= 2 && le(f.close, mul(f.ema21, 1.01)) && ge(f.close, mul(f.sma50, 0.99)),
    // the trim has no cooldown/veto split of its own: it is gated by the cooldown in the caller
    trim: pm === "INVESTED" && (votes === 1 || vetos.includes("VOL_EXTREME") || (ge(f.tsmomTrendZ, 2.5) && ge(f.yzPct, 0.75))),
  };
}

function rules1wStock({ f, db, pm, vetos, hardStop }: Ctx): Conds {
  return {
    riskOff: (lt(f.close, mul(f.sma50, 1 - db)) && lt(f.tsmomTrendZ, -0.25)) || hardStop,
    // without a benchmark (resMomZ null) the comparisons are false: no new entries
    buyBase: pm !== "INVESTED" && gt(f.close, mul(f.sma50, 1 + db)) && gt(f.ema21, f.sma50) && gt(f.tsmomTrendZ, 0.35) && gt(f.resMomZ, 0.25),
    accBase: pm === "INVESTED" && gt(f.close, f.sma50) && gt(f.tsmomTrendZ, 0.2) && ge(f.resMomZ, 0) && le(f.close, mul(f.supportHigh, 1.02)),
    trim: pm === "INVESTED" && (lt(f.resMomZ, -0.5) || (vetos.includes("LOTTERY_OVERHEATED") && gt(f.tsmomTrendZ, 1.8)) || vetos.includes("VOL_EXTREME") || (lt(f.close, mul(f.ema21, 0.975)) && lt(f.tsmomTrendZ, 0.15))),
  };
}

function rules1dEtf({ f, db, pm, hardStop }: Ctx): Conds {
  return {
    riskOff: (lt(f.close, mul(f.sma200, 1 - db)) && lt(f.sma50, f.sma200)) || hardStop,
    accBase:
      gt(f.close, mul(f.sma200, 1.005)) &&
      gt(f.sma50, mul(f.sma200, 0.99)) &&
      between(f.shortExtZ, 1.25, 3.0) &&
      (le(f.close, mul(f.sma50, 1.01)) || le(f.low, mul(f.supportHigh, 1.005))) &&
      le(f.eta, 1.0) &&
      f.highTurnoverAlert !== true,
    buyBase: pm !== "INVESTED" && gt(f.close, mul(f.sma200, 1.01)) && gt(f.close, f.sma50) && le(f.prevClose, f.prevSupportHigh) && gt(f.close, mul(f.supportHigh, 1.005)) && between(f.eta, -0.3, 2.0),
    trim: pm === "INVESTED" && ((le(f.shortExtZ, -2.25) && ge(f.yzPct, 0.75)) || (lt(f.close, mul(f.sma50, 1 - db)) && lt(f.prevClose, mul(f.prevSma50, 1 - db)))),
  };
}

function rules1dStock({ f, db, pm, vetos, hardStop }: Ctx): Conds {
  return {
    riskOff: (lt(f.close, mul(f.sma200, 1 - db)) && lt(f.prevClose, mul(f.prevSma200, 1 - db))) || hardStop,
    // low-turnover pullback accumulation
    accBase: gt(f.close, mul(f.sma200, 1.01)) && gt(f.sma50, f.sma200) && gt(f.resMomZ, 0) && between(f.shortExtZ, 1.5, 3.0) && ge(f.close, mul(f.sma50, 0.95)) && le(f.close, mul(f.sma50, 1.03)) && le(f.eta, 0.75) && f.highTurnoverAlert !== true,
    // continuation with positive turnover
    buyBase: pm !== "INVESTED" && gt(f.close, mul(f.sma200, 1.02)) && gt(f.close, mul(f.sma50, 1.01)) && gt(f.close, f.supportHigh) && gt(f.resMomZ, 0.3) && between(f.eta, 0.3, 2.2) && gt(f.shortExtZ, -2.0),
    trim: pm === "INVESTED" && ((vetos.includes("LOTTERY_OVERHEATED") && le(f.shortExtZ, -2.25)) || (ge(f.ivolRatio, 2.0) && le(f.shortExtZ, -1.8)) || (lt(f.close, mul(f.sma50, 1 - db)) && lt(f.prevClose, mul(f.prevSma50, 1 - db)) && lt(f.resMomZ, 0))),
  };
}

const RULES: Record<SignalTimeframe, Record<AssetProfile, (c: Ctx) => Conds>> = { "1W": { INDEX_ETF: rules1wEtf, SINGLE_STOCK: rules1wStock }, "1D": { INDEX_ETF: rules1dEtf, SINGLE_STOCK: rules1dStock } };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Volatility budget in [0.25, 1]: clamp(targetVol / max(yzAnn, 0.08)). */
export const baseVolWeight = (yzAnn: number, targetVol: number): number => clamp(targetVol / Math.max(yzAnn, VOL_FLOOR), BASE_WEIGHT_MIN, BASE_WEIGHT_MAX);
export const indicativeWeight = (mode: PositionMode, base: number): number => (mode === "FLAT" ? 0 : mode === "REDUCED" ? 0.5 * base : base);

/**
 * One bar of the machine. Priority when several conditions hold (defensive first): RISK_OFF > TRIM > ACCUMULATE > BUY_TREND > WAIT_VETO > HOLD.
 *
 * Trailing stop: the hard stop is checked against the stop INHERITED from t - 1 BEFORE it is raised with the close of t (raising it first would make a
 * stop-out impossible: the stop would always sit below the close). Entering from FLAT initialises it at close - mult x ATR; staying in raises it (never lowers it).
 */
export function stepSignal(mem: EngineMemory, f: SignalFeatures, tf: SignalTimeframe, profile: AssetProfile): { mem: EngineMemory; bar: SignalBar } {
  const cfg = ENGINE_CONFIG[tf][profile];
  const idle = (): { mem: EngineMemory; bar: SignalBar } => ({
    mem,
    bar: { time: f.time, ready: false, state: "HOLD", prevPositionMode: mem.positionMode, positionMode: mem.positionMode, vetos: [], voteSum: null, trailingStop: mem.trailingStop, hardStopBreached: false, baseVolWeight: null, indicativeWeight: 0 },
  });
  if (!isReady(f, tf)) return idle();
  const close = f.close as number;
  const atr14 = f.atr14 as number;
  const yz = f.yzAnn as number;

  const vetos = collectVetos(f, tf, profile);
  const hardStop = mem.positionMode !== "FLAT" && mem.trailingStop !== null && close < mem.trailingStop;
  // bars elapsed since the last executed action, counting this one (an action at bar t allows the next one at t + cooldownBars); breaking the stop skips it
  const cooldownOk = hardStop || mem.barsSinceAction + 1 >= cfg.cooldownBars;
  const etf1w = tf === "1W" && profile === "INDEX_ETF";
  const votes = etf1w ? updateVotes(mem.votes, f, cfg.maDeadbandPct) : mem.votes;
  const voteSum = etf1w ? votes.vMa + votes.vTsmom + votes.vStruct : null;

  const c = RULES[tf][profile]({ f, tf, profile, db: cfg.maDeadbandPct, pm: mem.positionMode, vetos, hardStop, voteSum });
  const clean = vetos.length === 0;
  const accumulate = c.accBase && cooldownOk && clean;
  const buy = c.buyBase && cooldownOk && clean;
  const trim = c.trim && cooldownOk;
  // WAIT_VETO: flat, the entry would be on but for a veto. The 1W index-ETF rule is the looser "two or more votes".
  const waitVeto = mem.positionMode === "FLAT" && vetos.length > 0 && (etf1w ? (voteSum ?? 0) >= 2 : (c.accBase || c.buyBase) && cooldownOk);
  const state: EquitySignalState = c.riskOff ? "RISK_OFF" : trim ? "TRIM" : accumulate ? "ACCUMULATE" : buy ? "BUY_TREND" : waitVeto ? "WAIT_VETO" : "HOLD";

  const positionMode = POSITION_AFTER[state] ?? mem.positionMode;
  let trailingStop: number | null;
  if (positionMode === "FLAT") trailingStop = null;
  else if (mem.positionMode === "FLAT" || mem.trailingStop === null) trailingStop = close - cfg.atrMult * atr14;
  else trailingStop = Math.max(mem.trailingStop, close - cfg.atrMult * atr14);

  const executed = state === "BUY_TREND" || state === "ACCUMULATE" || state === "TRIM" || (state === "RISK_OFF" && mem.positionMode !== "FLAT");
  const base = baseVolWeight(yz, cfg.targetVol);
  return {
    mem: { positionMode, trailingStop, barsSinceAction: executed ? 0 : mem.barsSinceAction + 1, votes },
    bar: { time: f.time, ready: true, state, prevPositionMode: mem.positionMode, positionMode, vetos, voteSum, trailingStop, hardStopBreached: hardStop, baseVolWeight: base, indicativeWeight: indicativeWeight(positionMode, base) },
  };
}

/** Runs the machine over precomputed features. */
export function runSignalMachine(features: SignalFeatures[], tf: SignalTimeframe, profile: AssetProfile): SignalBar[] {
  let mem = INITIAL_MEMORY;
  return features.map((f) => {
    const r = stepSignal(mem, f, tf, profile);
    mem = r.mem;
    return r.bar;
  });
}

export type SignalSeriesInput = { bars: Bar[]; /** Benchmark bars of the same timeframe (needed by the single-stock rules; ETFs ignore it). */ bench: Bar[] | null; tf: SignalTimeframe; profile: AssetProfile };

/** The state of every bar of `bars`. Reconstructed from the loaded history: the position and stop depend on where the history starts. */
export function evaluateSignalSeries(input: SignalSeriesInput): SignalBar[] {
  return runSignalMachine(buildSignalFeatures(input), input.tf, input.profile);
}
