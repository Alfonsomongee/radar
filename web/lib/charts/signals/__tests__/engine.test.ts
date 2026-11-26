import { describe, expect, it } from "vitest";
import { BASE_WEIGHT_MAX, BASE_WEIGHT_MIN, ENGINE_CONFIG } from "../config";
import { assetProfileOf, baseVolWeight, collectVetos, indicativeWeight, INITIAL_MEMORY, isReady, runSignalMachine, stepSignal, updateVotes } from "../equitySignalEngine";
import type { AssetProfile, EngineMemory, EquitySignalState, SignalFeatures, SignalTimeframe } from "../types";

/** A ready, neutral feature vector (price at its averages, nothing extreme). */
const base: SignalFeatures = {
  time: 0,
  close: 100,
  prevClose: 100,
  low: 99,
  sma20: 100,
  ema21: 100,
  sma50: 100,
  sma200: 100,
  prevSma50: 100,
  prevSma200: 100,
  atr14: 2,
  yzAnn: 0.3,
  yzPct: 0.5,
  tsmomTrendZ: 0,
  resMomZ: 0,
  ivolRatio: 1,
  eta: 0,
  highTurnoverAlert: false,
  shortExtZ: 0,
  amihudZ: 0,
  arSpreadZ: 0,
  tugZ: 0,
  gapFadeExtreme: false,
  maxReturnPct: 0.5,
  bearReboundPrecondition: false,
  supportHigh: 100,
  prevSupportHigh: 100,
};
const feat = (o: Partial<SignalFeatures> = {}, time = 0): SignalFeatures => ({ ...base, ...o, time });
const run = (fs: SignalFeatures[], tf: SignalTimeframe, profile: AssetProfile) => runSignalMachine(fs.map((f, i) => ({ ...f, time: i })), tf, profile);
const states = (fs: SignalFeatures[], tf: SignalTimeframe, profile: AssetProfile): EquitySignalState[] => run(fs, tf, profile).map((b) => b.state);
const step = (mem: Partial<EngineMemory>, f: Partial<SignalFeatures>, tf: SignalTimeframe, profile: AssetProfile) => stepSignal({ ...INITIAL_MEMORY, ...mem }, feat(f), tf, profile);

// bullish 1W / ETF bar: price 10 % above its 50-bar average, EMA 21 above it, positive momentum
const bull1w = (o: Partial<SignalFeatures> = {}) => feat({ close: 110, sma50: 100, ema21: 105, supportHigh: 105, tsmomTrendZ: 0.5, ...o });
// the same with a wide ATR, so the trailing stop sits far below and a weak bar does not stop the position out
const wide = (o: Partial<SignalFeatures> = {}) => bull1w({ atr14: 8, ...o });

describe("configuration pinned by the specification", () => {
  it("dead band, cooldown, ATR multiple and target volatility per (timeframe, profile)", () => {
    expect(ENGINE_CONFIG["1W"].INDEX_ETF).toEqual({ maDeadbandPct: 0.015, cooldownBars: 2, atrMult: 2.0, targetVol: 0.15 });
    expect(ENGINE_CONFIG["1W"].SINGLE_STOCK).toEqual({ maDeadbandPct: 0.025, cooldownBars: 2, atrMult: 2.5, targetVol: 0.35 });
    expect(ENGINE_CONFIG["1D"].INDEX_ETF).toEqual({ maDeadbandPct: 0.015, cooldownBars: 5, atrMult: 2.5, targetVol: 0.15 });
    expect(ENGINE_CONFIG["1D"].SINGLE_STOCK).toEqual({ maDeadbandPct: 0.03, cooldownBars: 5, atrMult: 3.0, targetVol: 0.35 });
  });
  it("asset profile detection: known index / sector ETFs, everything else is a single stock", () => {
    for (const s of ["SPY", "QQQ", "SMH", "IWM", "DIA", "VTI", "VOO", "XLK", "XLRE"]) expect(assetProfileOf(s)).toBe("INDEX_ETF");
    for (const s of ["NVDA", "AAPL", "MSTR", "XLNX"]) expect(assetProfileOf(s)).toBe("SINGLE_STOCK");
  });
});

describe("volatility budget", () => {
  it("clamp(targetVol / max(yzAnn, 0.08), 0.25, 1) and the weight by position mode", () => {
    expect(baseVolWeight(0.3, 0.15)).toBeCloseTo(0.5, 12);
    expect(baseVolWeight(0.03, 0.15)).toBe(BASE_WEIGHT_MAX); // the 8 % floor makes the raw weight 1.875: capped at 1
    expect(baseVolWeight(0.03, 0.35)).toBe(BASE_WEIGHT_MAX);
    expect(baseVolWeight(2, 0.15)).toBe(BASE_WEIGHT_MIN);
    expect(baseVolWeight(0.5, 0.35)).toBeCloseTo(0.7, 12);
    expect(indicativeWeight("FLAT", 0.8)).toBe(0);
    expect(indicativeWeight("REDUCED", 0.8)).toBeCloseTo(0.4, 12);
    expect(indicativeWeight("INVESTED", 0.8)).toBe(0.8);
  });
  it("a bar carries both the budget and the weight of its resulting position", () => {
    const r = step({}, bull1w(), "1W", "INDEX_ETF").bar;
    expect(r.state).toBe("BUY_TREND");
    expect(r.baseVolWeight).toBeCloseTo(0.5, 12);
    expect(r.indicativeWeight).toBeCloseTo(0.5, 12);
    expect(step({}, feat(), "1W", "INDEX_ETF").bar.indicativeWeight).toBe(0);
  });
});

describe("non-directional vetoes", () => {
  it("shared vetoes", () => {
    expect(collectVetos(feat({ yzPct: 0.9 }), "1W", "INDEX_ETF")).toEqual(["VOL_EXTREME"]);
    expect(collectVetos(feat({ yzPct: 0.89 }), "1W", "INDEX_ETF")).toEqual([]);
    expect(collectVetos(feat({ amihudZ: 2.5 }), "1D", "INDEX_ETF")).toEqual(["LIQUIDITY_STRESS"]);
    expect(collectVetos(feat({ arSpreadZ: 2.5 }), "1D", "SINGLE_STOCK")).toEqual(["LIQUIDITY_STRESS"]);
    expect(collectVetos(feat({ tugZ: -2.5 }), "1W", "SINGLE_STOCK")).toEqual(["MICROSTRUCTURE_TUG"]);
    expect(collectVetos(feat({ gapFadeExtreme: true }), "1D", "INDEX_ETF")).toEqual(["MICROSTRUCTURE_TUG"]);
  });
  it("crash-rebound needs the precondition and volatility >= p80; on 1D the close must also be below the SMA 200", () => {
    const f = { bearReboundPrecondition: true, yzPct: 0.8 };
    expect(collectVetos(feat(f), "1W", "INDEX_ETF")).toEqual(["CRASH_REBOUND"]);
    expect(collectVetos(feat({ ...f, close: 101, sma200: 100 }), "1D", "INDEX_ETF")).toEqual([]);
    expect(collectVetos(feat({ ...f, close: 99, sma200: 100 }), "1D", "INDEX_ETF")).toEqual(["CRASH_REBOUND"]);
    expect(collectVetos(feat({ ...f, yzPct: 0.79 }), "1W", "INDEX_ETF")).toEqual([]);
  });
  it("single-stock only: lottery, idiosyncratic volatility, turnover distribution (1W) and extreme turnover (1D)", () => {
    expect(collectVetos(feat({ maxReturnPct: 0.9 }), "1D", "SINGLE_STOCK")).toEqual(["LOTTERY_OVERHEATED"]);
    expect(collectVetos(feat({ maxReturnPct: 0.99 }), "1D", "INDEX_ETF")).toEqual([]);
    expect(collectVetos(feat({ ivolRatio: 1.8 }), "1W", "SINGLE_STOCK")).toEqual(["IDIO_VOL_SPIKE"]);
    expect(collectVetos(feat({ ivolRatio: 3 }), "1W", "INDEX_ETF")).toEqual([]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 99, ema21: 100 }), "1W", "SINGLE_STOCK")).toEqual(["HIGH_TURNOVER_DISTRIBUTION"]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 101, ema21: 100 }), "1W", "SINGLE_STOCK")).toEqual([]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 99, prevClose: 100 }), "1D", "SINGLE_STOCK")).toEqual(["TURNOVER_EXTREME"]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 101, prevClose: 100, shortExtZ: -2 }), "1D", "SINGLE_STOCK")).toEqual(["TURNOVER_EXTREME"]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 101, prevClose: 100, shortExtZ: -1.9 }), "1D", "SINGLE_STOCK")).toEqual([]);
  });
  it("index-ETF 1D only: high-turnover sell-off", () => {
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 99, prevClose: 100 }), "1D", "INDEX_ETF")).toEqual(["HIGH_TURNOVER_SELLOFF"]);
    expect(collectVetos(feat({ highTurnoverAlert: true, close: 99, prevClose: 100 }), "1W", "INDEX_ETF")).toEqual([]);
  });
  it("simultaneous vetoes are all reported, in a fixed order", () => {
    const v = collectVetos(feat({ yzPct: 0.95, amihudZ: 3, tugZ: 3, maxReturnPct: 0.95, ivolRatio: 2, bearReboundPrecondition: true }), "1W", "SINGLE_STOCK");
    expect(v).toEqual(["VOL_EXTREME", "LIQUIDITY_STRESS", "MICROSTRUCTURE_TUG", "CRASH_REBOUND", "LOTTERY_OVERHEATED", "IDIO_VOL_SPIKE"]);
  });
  it("a missing value never raises a veto", () => {
    expect(collectVetos(feat({ yzPct: null, amihudZ: null, arSpreadZ: null, tugZ: null, maxReturnPct: null, ivolRatio: null, highTurnoverAlert: null, bearReboundPrecondition: null }), "1D", "SINGLE_STOCK")).toEqual([]);
  });
  it("any veto blocks new entries and shows up as WAIT_VETO while flat", () => {
    const r = step({}, bull1w({ amihudZ: 3 }), "1W", "INDEX_ETF").bar;
    expect(r.vetos).toEqual(["LIQUIDITY_STRESS"]);
    expect(r.state).toBe("WAIT_VETO");
    expect(r.positionMode).toBe("FLAT");
  });
});

describe("1W · INDEX_ETF: three votes with hysteresis", () => {
  it("votes only change at their own thresholds and keep their memory in between", () => {
    const db = ENGINE_CONFIG["1W"].INDEX_ETF.maDeadbandPct;
    let v = updateVotes({ vMa: 0, vTsmom: 0, vStruct: 0 }, bull1w(), db);
    expect(v).toEqual({ vMa: 1, vTsmom: 1, vStruct: 1 });
    // inside every dead band: close 100.5 vs SMA 50 = 100, z = 0, EMA 21 = SMA 50
    v = updateVotes(v, feat({ close: 100.5, sma50: 100, ema21: 100, tsmomTrendZ: 0 }), db);
    expect(v).toEqual({ vMa: 1, vTsmom: 1, vStruct: 1 });
    v = updateVotes(v, feat({ close: 98, sma50: 100, ema21: 100, tsmomTrendZ: 0 }), db); // below SMA 50 x 0.985 -> MA vote flips; 98 < 100 x 0.97 is false
    expect(v).toEqual({ vMa: 0, vTsmom: 1, vStruct: 1 });
    v = updateVotes(v, feat({ close: 99, sma50: 100, ema21: 100, tsmomTrendZ: 0.2 }), db); // 99 is inside the dead band: the MA vote stays 0
    expect(v.vMa).toBe(0);
    v = updateVotes(v, feat({ close: 96, sma50: 100, ema21: 100, tsmomTrendZ: -0.3 }), db);
    expect(v).toEqual({ vMa: 0, vTsmom: 0, vStruct: 0 }); // close < EMA21 x 0.97 breaks the structure vote
  });

  it("BUY_TREND with 3 votes, then HOLD while invested", () => {
    const r = run([bull1w(), bull1w({ close: 111 }), bull1w({ close: 112 })], "1W", "INDEX_ETF");
    expect(r.map((b) => b.state)).toEqual(["BUY_TREND", "HOLD", "HOLD"]);
    expect(r.map((b) => b.positionMode)).toEqual(["INVESTED", "INVESTED", "INVESTED"]);
    expect(r.map((b) => b.voteSum)).toEqual([3, 3, 3]);
  });

  it("RISK_OFF when no vote is left, even while flat", () => {
    const bear = feat({ close: 90, sma50: 100, ema21: 95, tsmomTrendZ: -1 });
    expect(step({}, bear, "1W", "INDEX_ETF").bar.state).toBe("RISK_OFF");
    const inv = run([bull1w(), bear], "1W", "INDEX_ETF");
    expect(inv[1]?.state).toBe("RISK_OFF");
    expect(inv[1]?.positionMode).toBe("FLAT");
    expect(inv[1]?.trailingStop).toBeNull();
  });

  it("ACCUMULATE on a pullback to the EMA 21 while invested and voted bullish; TRIM when only one vote is left", () => {
    // pullback: close 106.5 <= EMA21 106 x 1.01, >= SMA50 x 0.99; votes: MA bullish (105.5 > 101.5), tsmom bullish, structure bullish
    const pull = feat({ close: 106.5, sma50: 100, ema21: 106, supportHigh: 106, tsmomTrendZ: 0.5 });
    const r = run([bull1w(), pull, pull, pull], "1W", "INDEX_ETF");
    expect(r[0]?.state).toBe("BUY_TREND");
    expect(r[1]?.state).toBe("HOLD"); // cooldown (2 bars) after the buy
    expect(r[2]?.state).toBe("ACCUMULATE");
    // one vote left: MA bearish memory, tsmom bearish, structure bullish -> TRIM
    const weak = feat({ close: 98, sma50: 100, ema21: 100.5, tsmomTrendZ: -0.5, atr14: 8 });
    const t = run([wide(), wide(), wide(), weak], "1W", "INDEX_ETF");
    expect(t[3]?.voteSum).toBe(1);
    expect(t[3]?.state).toBe("TRIM");
    expect(t[3]?.positionMode).toBe("REDUCED");
    expect(t[3]?.indicativeWeight).toBeCloseTo(0.5 * (t[3]?.baseVolWeight as number), 12);
  });

  it("TRIM on volatility extreme (a veto) and on an exhausted trend with high volatility", () => {
    const calm = [wide(), wide(), wide()];
    expect(run([...calm, wide({ yzPct: 0.95 })], "1W", "INDEX_ETF")[3]?.state).toBe("TRIM");
    expect(run([...calm, wide({ tsmomTrendZ: 2.6, yzPct: 0.8 })], "1W", "INDEX_ETF")[3]?.state).toBe("TRIM");
    expect(run([...calm, wide({ tsmomTrendZ: 2.6, yzPct: 0.7 })], "1W", "INDEX_ETF")[3]?.state).toBe("HOLD");
  });

  it("re-enters from REDUCED with BUY_TREND once the votes and the price allow it", () => {
    const weak = feat({ close: 98, sma50: 100, ema21: 100.5, tsmomTrendZ: -0.5, atr14: 8 });
    const r = run([wide(), wide(), wide(), weak, wide(), wide(), wide()], "1W", "INDEX_ETF");
    expect(r[3]?.positionMode).toBe("REDUCED");
    const again = r.slice(4).find((b) => b.state === "BUY_TREND");
    expect(again?.positionMode).toBe("INVESTED");
  });
});

describe("1W · SINGLE_STOCK", () => {
  const stock = (o: Partial<SignalFeatures> = {}) => feat({ close: 103, sma50: 100, ema21: 101, supportHigh: 101, tsmomTrendZ: 0.5, resMomZ: 0.5, ...o });
  it("BUY_TREND needs the 2.5 % band, EMA 21 > SMA 50, momentum z > 0.35 and residual momentum > 0.25", () => {
    expect(step({}, stock(), "1W", "SINGLE_STOCK").bar.state).toBe("BUY_TREND");
    expect(step({}, stock({ close: 102.4 }), "1W", "SINGLE_STOCK").bar.state).toBe("HOLD");
    expect(step({}, stock({ tsmomTrendZ: 0.3 }), "1W", "SINGLE_STOCK").bar.state).toBe("HOLD");
    expect(step({}, stock({ resMomZ: 0.2 }), "1W", "SINGLE_STOCK").bar.state).toBe("HOLD");
  });
  it("without a benchmark (resMomZ null) there are no new entries", () => {
    expect(step({}, stock({ resMomZ: null }), "1W", "SINGLE_STOCK").bar.state).toBe("HOLD");
  });
  it("a veto turns a would-be entry into WAIT_VETO", () => {
    expect(step({}, stock({ maxReturnPct: 0.95 }), "1W", "SINGLE_STOCK").bar.state).toBe("WAIT_VETO");
  });
  it("RISK_OFF below the band with negative momentum; TRIM on negative residual momentum, lottery + strong trend, or volatility extreme", () => {
    expect(step({}, stock({ close: 97, tsmomTrendZ: -0.3 }), "1W", "SINGLE_STOCK").bar.state).toBe("RISK_OFF");
    // far above the support band (nothing to add) and with a wide ATR (the stop sits far below)
    const s0 = stock({ close: 110, atr14: 8 });
    const inv = (o: Partial<SignalFeatures>) => run([s0, s0, s0, { ...s0, ...o }], "1W", "SINGLE_STOCK")[3]?.state;
    expect(inv({ resMomZ: -0.6 })).toBe("TRIM");
    expect(inv({ maxReturnPct: 0.95, tsmomTrendZ: 1.9 })).toBe("TRIM");
    expect(inv({ yzPct: 0.95 })).toBe("TRIM");
    expect(inv({ close: 98, ema21: 101, tsmomTrendZ: 0.1 })).toBe("TRIM");
    expect(inv({})).toBe("HOLD");
  });
  it("ACCUMULATE a pullback to the support band while invested with positive momentum", () => {
    const pull = stock({ close: 101.5, tsmomTrendZ: 0.25, resMomZ: 0.1 });
    const r = run([stock(), pull, pull], "1W", "SINGLE_STOCK");
    expect(r[1]?.state).toBe("HOLD"); // 2-bar cooldown after the entry
    expect(r[2]?.state).toBe("ACCUMULATE");
  });
});

describe("1D rules", () => {
  const etfAcc = (o: Partial<SignalFeatures> = {}) => feat({ close: 104, sma200: 100, sma50: 102, low: 101, supportHigh: 102, prevSupportHigh: 102, prevClose: 103, shortExtZ: 2, eta: 0.5, ...o });
  it("INDEX_ETF: ACCUMULATE on a retracement in an uptrend, blocked by turnover, a missing η or an over-stretched z", () => {
    expect(step({}, etfAcc(), "1D", "INDEX_ETF").bar.state).toBe("ACCUMULATE");
    expect(step({}, etfAcc({ highTurnoverAlert: true }), "1D", "INDEX_ETF").bar.state).not.toBe("ACCUMULATE");
    expect(step({}, etfAcc({ eta: null }), "1D", "INDEX_ETF").bar.state).not.toBe("ACCUMULATE");
    expect(step({}, etfAcc({ eta: 1.1 }), "1D", "INDEX_ETF").bar.state).not.toBe("ACCUMULATE");
    expect(step({}, etfAcc({ shortExtZ: 3.1 }), "1D", "INDEX_ETF").bar.state).not.toBe("ACCUMULATE");
    expect(step({}, etfAcc({ shortExtZ: 1.2 }), "1D", "INDEX_ETF").bar.state).not.toBe("ACCUMULATE");
  });
  it("INDEX_ETF: BUY_TREND on a breakout above the support band after being below it", () => {
    const f = feat({ close: 106, prevClose: 100, sma200: 100, sma50: 101, supportHigh: 101, prevSupportHigh: 101, eta: 1, shortExtZ: 0 });
    expect(step({}, f, "1D", "INDEX_ETF").bar.state).toBe("BUY_TREND");
    expect(step({}, { ...f, prevClose: 102 }, "1D", "INDEX_ETF").bar.state).toBe("HOLD"); // it was already above the band
    expect(step({}, { ...f, eta: 2.1 }, "1D", "INDEX_ETF").bar.state).toBe("HOLD");
  });
  it("INDEX_ETF: RISK_OFF below the 200-bar average with SMA 50 under it; TRIM after a deep stretch or two closes under SMA 50", () => {
    expect(step({}, feat({ close: 98, sma200: 100, sma50: 99 }), "1D", "INDEX_ETF").bar.state).toBe("RISK_OFF");
    const buy = feat({ close: 106, prevClose: 100, sma200: 100, sma50: 101, supportHigh: 101, prevSupportHigh: 101, eta: 1, atr14: 10 });
    const hold = feat({ close: 106, prevClose: 106, sma200: 100, sma50: 101, supportHigh: 101, prevSupportHigh: 101, eta: 1, atr14: 10 });
    const seq = (last: Partial<SignalFeatures>) => run([buy, ...Array.from({ length: 5 }, () => hold), feat({ sma200: 90, sma50: 100, supportHigh: 100, prevSupportHigh: 100, ...last })], "1D", "INDEX_ETF")[6]?.state;
    expect(seq({ close: 104, prevClose: 105, shortExtZ: -2.3, yzPct: 0.8 })).toBe("TRIM");
    expect(seq({ close: 98, prevClose: 98, prevSma50: 100 })).toBe("TRIM");
    expect(seq({ close: 98, prevClose: 101, prevSma50: 100 })).toBe("HOLD");
  });

  const stockAcc = (o: Partial<SignalFeatures> = {}) => feat({ close: 105, prevClose: 104, sma200: 100, sma50: 104, supportHigh: 106, prevSupportHigh: 106, resMomZ: 0.4, shortExtZ: 1.8, eta: 0.2, ...o });
  it("SINGLE_STOCK: the same retracement (z = +1.80) accumulates with low turnover and is blocked with high turnover", () => {
    const calm = step({}, stockAcc({ eta: 0.2, highTurnoverAlert: false }), "1D", "SINGLE_STOCK").bar;
    expect(calm.state).toBe("ACCUMULATE");
    const busy = step({}, stockAcc({ eta: 1.6, highTurnoverAlert: true }), "1D", "SINGLE_STOCK").bar;
    expect(busy.state).not.toBe("ACCUMULATE");
    expect(busy.state).not.toBe("BUY_TREND");
    // with high turnover and a falling close the same retracement is also a veto
    const sell = step({}, stockAcc({ eta: 1.6, highTurnoverAlert: true, close: 103.9, prevClose: 104 }), "1D", "SINGLE_STOCK").bar;
    expect(sell.vetos).toContain("TURNOVER_EXTREME");
    expect(sell.state).not.toBe("ACCUMULATE");
  });
  it("SINGLE_STOCK: BUY_TREND = continuation with positive turnover rotation", () => {
    const f = feat({ close: 108, prevClose: 105, sma200: 100, sma50: 104, supportHigh: 105, prevSupportHigh: 105, resMomZ: 0.5, eta: 1.0, shortExtZ: 0.5 });
    expect(step({}, f, "1D", "SINGLE_STOCK").bar.state).toBe("BUY_TREND");
    expect(step({}, { ...f, eta: 0.2 }, "1D", "SINGLE_STOCK").bar.state).toBe("HOLD"); // no rotation, no continuation
    expect(step({}, { ...f, resMomZ: 0.2 }, "1D", "SINGLE_STOCK").bar.state).toBe("HOLD");
    expect(step({}, { ...f, shortExtZ: -2.1 }, "1D", "SINGLE_STOCK").bar.state).toBe("HOLD");
  });
  it("SINGLE_STOCK: RISK_OFF needs two closes 3 % under the SMA 200; TRIM on lottery + reversal, idiosyncratic spike or two weak closes with negative residual momentum", () => {
    expect(step({}, feat({ close: 96, prevClose: 96, sma200: 100, prevSma200: 100 }), "1D", "SINGLE_STOCK").bar.state).toBe("RISK_OFF");
    expect(step({}, feat({ close: 96, prevClose: 100, sma200: 100, prevSma200: 100 }), "1D", "SINGLE_STOCK").bar.state).toBe("HOLD");
    const entry = feat({ close: 108, prevClose: 105, sma200: 100, sma50: 104, supportHigh: 105, prevSupportHigh: 105, resMomZ: 0.5, eta: 1.0, shortExtZ: 0.5, atr14: 10 });
    const hold = { ...entry, prevClose: 108 };
    const seq = (last: Partial<SignalFeatures>) => run([entry, ...Array.from({ length: 5 }, () => hold), { ...hold, ...last }], "1D", "SINGLE_STOCK")[6]?.state;
    expect(seq({ maxReturnPct: 0.95, shortExtZ: -2.3 })).toBe("TRIM");
    expect(seq({ ivolRatio: 2.1, shortExtZ: -1.9 })).toBe("TRIM");
    expect(seq({ close: 100.5, prevClose: 100.5, sma50: 104, prevSma50: 104, resMomZ: -0.2 })).toBe("TRIM");
    expect(seq({})).toBe("HOLD");
  });
});

describe("ATR trailing stop of the machine", () => {
  const entry = bull1w({ close: 110 }); // 1W ETF: multiple 2.0, ATR 2 -> initial stop 106
  it("initialises at close - mult x ATR when entering from FLAT", () => {
    expect(step({}, entry, "1W", "INDEX_ETF").bar.trailingStop).toBe(106);
  });
  it("ratchets up with the close and never down", () => {
    const r = run([entry, bull1w({ close: 115 }), bull1w({ close: 112 })], "1W", "INDEX_ETF");
    expect(r.map((b) => b.trailingStop)).toEqual([106, 111, 111]);
  });
  it("is checked against the stop INHERITED from t - 1, before it is raised with the close of t", () => {
    // stop after the second bar = 111. At bar 3 the close is 110.9: breached by the inherited stop, although close - 4 = 106.9 is far below it
    const r = run([entry, bull1w({ close: 115 }), bull1w({ close: 110.9 })], "1W", "INDEX_ETF");
    expect(r[2]?.hardStopBreached).toBe(true);
    expect(r[2]?.state).toBe("RISK_OFF");
    expect(r[2]?.positionMode).toBe("FLAT");
    expect(r[2]?.trailingStop).toBeNull();
    // 111.0 is not a breach (strict <) and leaves the stop where it was
    const ok = run([entry, bull1w({ close: 115 }), bull1w({ close: 111 })], "1W", "INDEX_ETF");
    expect(ok[2]?.hardStopBreached).toBe(false);
    expect(ok[2]?.trailingStop).toBe(111);
  });
  it("breaking the stop skips the cooldown: it fires one bar after the entry", () => {
    const r = run([entry, bull1w({ close: 105 })], "1W", "INDEX_ETF");
    expect(r[1]?.state).toBe("RISK_OFF");
  });
  it("after an exit the cooldown blocks an immediate re-entry (2 weekly bars), then allows it", () => {
    const again = bull1w({ close: 120 });
    const s = states([entry, bull1w({ close: 105 }), again, again, again], "1W", "INDEX_ETF");
    expect(s).toEqual(["BUY_TREND", "RISK_OFF", "HOLD", "BUY_TREND", "HOLD"]);
  });
  it("the stop multiple follows the profile and timeframe", () => {
    const f = { close: 110, atr14: 2 };
    expect(step({}, bull1w(f), "1W", "INDEX_ETF").bar.trailingStop).toBe(106);
    const stock = (o: Partial<SignalFeatures>) => feat({ close: 103, sma50: 100, ema21: 101, supportHigh: 101, tsmomTrendZ: 0.5, resMomZ: 0.5, atr14: 2, ...o });
    expect(step({}, stock({}), "1W", "SINGLE_STOCK").bar.trailingStop).toBe(103 - 2.5 * 2);
    const etfD = feat({ close: 106, prevClose: 100, sma200: 100, sma50: 101, supportHigh: 101, prevSupportHigh: 101, eta: 1, atr14: 2 });
    expect(step({}, etfD, "1D", "INDEX_ETF").bar.trailingStop).toBe(106 - 2.5 * 2);
    const stockD = feat({ close: 108, prevClose: 105, sma200: 100, sma50: 104, supportHigh: 105, prevSupportHigh: 105, resMomZ: 0.5, eta: 1, shortExtZ: 0.5, atr14: 2 });
    expect(step({}, stockD, "1D", "SINGLE_STOCK").bar.trailingStop).toBe(108 - 3 * 2);
  });
});

describe("cooldown", () => {
  it("TRIM and ACCUMULATE wait for the cooldown; the exit (RISK_OFF) does not", () => {
    const weak = feat({ close: 98, sma50: 100, ema21: 100.5, tsmomTrendZ: -0.5, atr14: 8 });
    // buy then an immediate one-vote bar: TRIM is held back by the 2-bar cooldown, and shown as HOLD
    expect(states([wide(), weak], "1W", "INDEX_ETF")).toEqual(["BUY_TREND", "HOLD"]);
    expect(states([wide(), weak, weak], "1W", "INDEX_ETF")).toEqual(["BUY_TREND", "HOLD", "TRIM"]);
    const dead = feat({ close: 90, sma50: 100, ema21: 95, tsmomTrendZ: -1 });
    expect(states([bull1w(), dead], "1W", "INDEX_ETF")).toEqual(["BUY_TREND", "RISK_OFF"]);
  });
  it("a 1D cooldown is five bars", () => {
    const entry = feat({ close: 108, prevClose: 105, sma200: 100, sma50: 104, supportHigh: 105, prevSupportHigh: 105, resMomZ: 0.5, eta: 1.0, shortExtZ: 0.5, atr14: 10 });
    const acc = feat({ close: 105, prevClose: 104, sma200: 100, sma50: 104, supportHigh: 106, prevSupportHigh: 106, resMomZ: 0.4, shortExtZ: 1.8, eta: 0.2, atr14: 10 });
    const s = states([entry, acc, acc, acc, acc, acc, acc], "1D", "SINGLE_STOCK");
    expect(s.slice(0, 6)).toEqual(["BUY_TREND", "HOLD", "HOLD", "HOLD", "HOLD", "ACCUMULATE"]); // five bars after the entry
    expect(s[6]).toBe("HOLD");
  });
});

describe("readiness and gaps", () => {
  it("while the features warm up the bar is HOLD, flat and not ready, and memory is untouched", () => {
    expect(isReady(feat({ sma50: null }), "1W")).toBe(false);
    expect(isReady(feat({ sma200: null }), "1D")).toBe(false);
    expect(isReady(feat({ sma200: null }), "1W")).toBe(true);
    const r = step({}, feat({ sma50: null }), "1W", "INDEX_ETF");
    expect(r.bar).toMatchObject({ ready: false, state: "HOLD", positionMode: "FLAT", vetos: [], indicativeWeight: 0 });
    expect(r.mem).toEqual(INITIAL_MEMORY);
  });
  it("a data hole while invested keeps the position and the stop", () => {
    const r = run([bull1w(), feat({ sma50: null, close: 50 })], "1W", "INDEX_ETF");
    expect(r[1]).toMatchObject({ ready: false, state: "HOLD", positionMode: "INVESTED", trailingStop: 106 });
  });
});
