import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { benchmarkResidual } from "./benchmarkResidual";
import { fromCloses, lcg, nonNull } from "./bars.test-util";
import { spreadArm } from "./liquidity";
import { overnightIntraday } from "./overnight";
import { rollingZ, Z_WINDOWS } from "./quant-common";
import { shortHorizonExtension } from "./shortHorizonExtension";
import { tailRiskLottery } from "./tailRiskLottery";
import { TSMOM_PARAMS_1W, tsmom, tsmomForClass } from "./tsmom";
import { yangZhang } from "./vol-regime";

const DAY = 86_400;
const T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;

/** Random OHLC bars with gaps (open = previous close x exp(gap)). */
function ohlc(n: number, seed = 5, start = 100, step = DAY): Bar[] {
  const r = lcg(seed);
  const out: Bar[] = [];
  let prev = start;
  for (let i = 0; i < n; i++) {
    const o = prev * Math.exp((r() - 0.5) * 0.02);
    const c = o * Math.exp((r() - 0.5) * 0.03);
    const h = Math.max(o, c) * Math.exp(r() * 0.01);
    const l = Math.min(o, c) * Math.exp(-r() * 0.01);
    out.push({ t: T0 + i * step, o, h, l, c, v: 1_000_000 * (0.5 + r()) });
    prev = c;
  }
  return out;
}
/** Bars whose closes follow the given log-returns from `start`. */
const fromLogReturns = (rets: number[], start = 100): Bar[] => {
  const closes = [start];
  let l = Math.log(start);
  for (const r of rets) {
    l += r;
    closes.push(Math.exp(l));
  }
  return fromCloses(closes);
};
const flat = (n: number, p = 100): Bar[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: p, h: p, l: p, c: p, v: 1000 }));

describe("rollingZ", () => {
  it("is causal, needs enough valid values and returns null for a constant window", () => {
    const x = Array.from({ length: 40 }, (_, i) => Math.sin(i));
    const z = rollingZ(x, 10, 5);
    expect(z.slice(0, 4).every((v) => v === null)).toBe(true);
    expect(z[4]).not.toBeNull();
    const w = x.slice(5, 15);
    const m = w.reduce((a, b) => a + b, 0) / 10;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / 9);
    expect(z[14]).toBeCloseTo(((x[14] as number) - m) / sd, 12);
    expect(rollingZ(Array(30).fill(3), 10, 5).every((v) => v === null)).toBe(true);
    expect(rollingZ(x.slice(0, 20), 10, 5)).toEqual(z.slice(0, 20));
    expect(Z_WINDOWS).toEqual({ "1d": { window: 63, min: 21 }, "1w": { window: 26, min: 12 } });
  });
});

describe("shortHorizonExtension (lagged volatility, no self-inclusion)", () => {
  // k = 2, W = 4: r_1..4 = +0.01, -0.01, +0.01, -0.01 (C_4 = 100), then C_5 = 100 e^0.02 and C_6 = 100 e^0.04
  const bars = fromLogReturns([0.01, -0.01, 0.01, -0.01, 0.02, 0.02]);
  const p = { lookbackK: 2, laggedVolWindowW: 4 };

  it("analytic vector: laggedVol = 0.02 / sqrt(3), R = 0.04, extZ = -sqrt(6)", () => {
    const r = shortHorizonExtension(bars, "1d", p);
    expect(r.laggedVol[6]).toBeCloseTo(0.02 / Math.sqrt(3), 12);
    expect(r.kBarLogReturn[6]).toBeCloseTo(0.04, 12);
    expect(Math.abs((r.extZ[6] as number) - -Math.sqrt(6))).toBeLessThan(1e-10);
    expect(r.extZ[6]).toBeCloseTo(-2.4494897428, 9);
    for (let t = 0; t <= 5; t++) expect(r.extZ[t]).toBeNull(); // warm-up of k + W = 6 bars
  });

  it("a pullback is positive, an over-extension negative", () => {
    const down = shortHorizonExtension(fromLogReturns([0.01, -0.01, 0.01, -0.01, -0.02, -0.02]), "1d", p);
    expect(down.extZ[6] as number).toBeGreaterThan(0);
    expect(down.extZ[6]).toBeCloseTo(Math.sqrt(6), 9);
  });

  it("does not include the current close in its own lagged volatility", () => {
    const base = shortHorizonExtension(bars, "1d", p);
    const bumped = shortHorizonExtension(
      bars.map((b, i) => (i === 6 ? { ...b, c: b.c * 1.5 } : b)),
      "1d",
      p,
    );
    expect(bumped.laggedVol[6]).toBe(base.laggedVol[6]);
    expect(bumped.extZ[6]).not.toBe(base.extZ[6]);
    // and the closes of the last k bars before t are not in it either: changing C_{t-1} (inside the k-bar move) leaves laggedVol untouched
    const mid = shortHorizonExtension(
      bars.map((b, i) => (i === 5 ? { ...b, c: b.c * 1.2 } : b)),
      "1d",
      p,
    );
    expect(mid.laggedVol[6]).toBe(base.laggedVol[6]);
  });

  it("default parameters: 5 / 20 in 1D and 4 / 12 in 1W; null for a flat series and for non-positive closes", () => {
    const b = ohlc(80, 3);
    expect(shortHorizonExtension(b, "1d").k).toBe(5);
    expect(shortHorizonExtension(b, "1d").w).toBe(20);
    expect(shortHorizonExtension(b, "1d").extZ.findIndex((v) => v !== null)).toBe(25);
    expect(shortHorizonExtension(b, "1w").extZ.findIndex((v) => v !== null)).toBe(16);
    expect(shortHorizonExtension(flat(60), "1d").extZ.every((v) => v === null)).toBe(true);
    const bad = shortHorizonExtension(
      b.map((x, i) => (i === 40 ? { ...x, c: 0 } : x)),
      "1d",
    );
    expect(bad.extZ[40]).toBeNull();
    expect(bad.extZ[44]).not.toBeNull(); // C_40 lies inside the k-bar move of t = 44, which only uses C_39 and C_44
    expect(bad.extZ[50]).toBeNull(); // the lagged window [t-k-W, t-k] = [25, 45] holds the bad close
    expect(bad.extZ[66]).not.toBeNull();
    expect(nonNull(bad.extZ).every((v) => Number.isFinite(v))).toBe(true);
  });

  it("is point-in-time", () => {
    const b = ohlc(120, 8);
    const full = shortHorizonExtension(b, "1d");
    const head = shortHorizonExtension(b.slice(0, 70), "1d");
    expect(head.extZ).toEqual(full.extZ.slice(0, 70));
    expect(head.laggedVol).toEqual(full.laggedVol.slice(0, 70));
    expect(head.kBarLogReturn).toEqual(full.kBarLogReturn.slice(0, 70));
  });
});

describe("benchmarkResidual (rolling OLS against a benchmark)", () => {
  // W_beta = 6, L_res = 2, skip = 0, W_ivol = 4, F = 252
  const x = [0.01, -0.01, 0.02, -0.02, 0.01, -0.01];
  const delta = [-0.01, -0.01, 0, 0, 0.01, 0.01];
  const y = x.map((v, i) => 2 * v + (delta[i] as number));
  const bench = fromLogReturns(x);
  const asset = fromLogReturns(y);
  const override = { betaWindowW: 6, residualWindowL: 2, skipBars: 0, shortIvolWindow: 4, annualizationFactor: 252 };

  it("analytic vector at t = 6: beta 2, alpha 0, ivolReg = 0.01 sqrt(252), resMomZ = sqrt(2), ivolShort = 0.01 / sqrt(3) sqrt(252)", () => {
    const r = benchmarkResidual(asset, bench, "1d", { override });
    expect(r.beta[6]).toBeCloseTo(2, 10);
    expect(Math.abs(r.alphaAnn[6] as number)).toBeLessThan(1e-9);
    expect(r.ivolRegAnn[6]).toBeCloseTo(0.01 * Math.sqrt(252), 9);
    expect(r.resMomZ[6]).toBeCloseTo(Math.SQRT2, 9);
    expect(r.ivolShortAnn[6]).toBeCloseTo((0.01 / Math.sqrt(3)) * Math.sqrt(252), 9);
    expect(r.ivolRatio[6]).toBeCloseTo((0.01 / Math.sqrt(3)) / 0.01, 9);
    for (let t = 0; t < 6; t++) expect(r.beta[t]).toBeNull();
    expect(r.joined).toBe(7);
  });

  it("the residual momentum of the skipped bars uses the regression of t - skip", () => {
    const longer = fromLogReturns([...x, 0.03]);
    const asset2 = fromLogReturns([...y, 0.05]);
    const r = benchmarkResidual(asset2, longer, "1d", { override: { ...override, skipBars: 1 } });
    expect(r.resMomZ[6]).toBeNull(); // active from t >= W + skip = 7
    const ref = benchmarkResidual(asset, bench, "1d", { override });
    expect(r.resMomZ[7]).toBeCloseTo(ref.resMomZ[6] as number, 9); // same regression window and residuals as t_end = 6
  });

  it("strict inner join: an asset bar without a benchmark bar is dropped and nothing is carried forward", () => {
    const sparse = bench.filter((_, i) => i !== 3);
    const r = benchmarkResidual(asset, sparse, "1d", { override: { ...override, betaWindowW: 5 } });
    expect(r.joined).toBe(6);
    expect(r.beta[3]).toBeNull();
    expect(benchmarkResidual(asset, null, "1d", { override }).beta.every((v) => v === null)).toBe(true);
  });

  it("a flat benchmark has no beta; the asset against itself gives beta 1 and zero residual volatility", () => {
    const flatBench = benchmarkResidual(asset, flat(7), "1d", { override });
    expect(flatBench.beta.every((v) => v === null)).toBe(true);
    const same = benchmarkResidual(asset, asset, "1d", { override });
    expect(same.beta[6]).toBe(1);
    expect(same.alphaAnn[6]).toBe(0);
    expect(same.ivolRegAnn[6]).toBe(0);
    expect(same.ivolShortAnn[6]).toBe(0);
    expect(same.resMomZ[6]).toBeNull();
    expect(same.ivolRatio[6]).toBeNull();
  });

  it("a perfect fit with another beta keeps its own beta (no residual volatility, no residual momentum)", () => {
    const perfect = benchmarkResidual(fromLogReturns(x.map((v) => 2 * v)), bench, "1d", { override });
    expect(perfect.beta[6]).toBeCloseTo(2, 10);
    expect(perfect.ivolRegAnn[6]).toBe(0);
    expect(perfect.resMomZ[6]).toBeNull();
  });

  it("default windows and alignment key: weekly bars are joined by week", () => {
    const a = ohlc(200, 2);
    const b = ohlc(200, 3);
    const r = benchmarkResidual(a, b, "1d");
    expect(r.params).toMatchObject({ betaWindowW: 126, residualWindowL: 63, skipBars: 5, shortIvolWindow: 21, annualizationFactor: 252 });
    expect(r.beta.findIndex((v) => v !== null)).toBe(126);
    expect(r.resMomZ.findIndex((v) => v !== null)).toBe(131);
    expect(benchmarkResidual(a, b, "1w").params).toMatchObject({ betaWindowW: 52, residualWindowL: 26, skipBars: 1, shortIvolWindow: 12, annualizationFactor: 52 });
    const shifted = b.map((x) => ({ ...x, t: x.t + 3600 })); // same days, different stamps: only a key function joins them
    expect(benchmarkResidual(a, shifted, "1d").joined).toBe(0);
    expect(benchmarkResidual(a, shifted, "1d", { keyOf: (t) => Math.floor(t / DAY) }).joined).toBe(200);
  });

  it("is point-in-time: a prefix of the asset gives the same values, even with the whole benchmark", () => {
    const a = ohlc(260, 12);
    const b = ohlc(260, 13);
    const full = benchmarkResidual(a, b, "1d");
    for (const k of [140, 190, 230]) {
      const head = benchmarkResidual(a.slice(0, k), b, "1d");
      for (const key of ["beta", "alphaAnn", "ivolRegAnn", "ivolShortAnn", "ivolRatio", "resMomZ"] as const) expect(head[key]).toEqual(full[key].slice(0, k));
    }
    expect(nonNull(full.resMomZ).every(Number.isFinite)).toBe(true);
  });
});

describe("tailRiskLottery (MAX, drawdown, Ulcer, crash-rebound)", () => {
  it("analytic vector (W_max 4, topM 2, W_dd 5, W_ui 4): MAX = 0.10, drawdown = -0.01, Ulcer = sqrt(25.5)", () => {
    const bars = fromCloses([100, 110, 99, 108.9, 108.9]);
    const r = tailRiskLottery(bars, "1d", { maxWindow: 4, topM: 2, ddWindow: 5, ulcerWindow: 4, percentileWindow: 10, minPercentileBars: 1 });
    expect(r.maxReturnMean[4]).toBeCloseTo(0.1, 12);
    expect(r.drawdownFromPeak[4]).toBeCloseTo(-0.01, 12);
    expect(r.ulcerIndex[4]).toBeCloseTo(5.0497524692, 9);
    expect(r.maxReturnMean[3]).toBeNull();
    expect(r.drawdownFromPeak[0]).toBe(0);
    expect(r.drawdownFromPeak[2]).toBeCloseTo(99 / 110 - 1, 12);
  });

  it("MAX is the mean of the m largest simple returns, the percentile is a fraction in [0, 1] and the drawdown never exceeds 0", () => {
    const b = ohlc(400, 21);
    const r = tailRiskLottery(b, "1d");
    const t = 300;
    const rets: number[] = [];
    for (let j = t - 62; j <= t; j++) rets.push((b[j] as Bar).c / (b[j - 1] as Bar).c - 1);
    rets.sort((p, q) => q - p);
    expect(r.maxReturnMean[t]).toBeCloseTo(rets.slice(0, 5).reduce((s, v) => s + v, 0) / 5, 12);
    expect(nonNull(r.maxReturnPct).every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(nonNull(r.drawdownFromPeak).every((v) => v <= 0)).toBe(true);
    expect(r.maxReturnMean.findIndex((v) => v !== null)).toBe(63);
    expect(r.maxReturnPct.findIndex((v) => v !== null)).toBe(63 + 20); // 21 values of MAX are needed
  });

  it("bearReboundPrecondition: a deep drawdown followed by a +8 % rebound over k bars", () => {
    const closes = [100, 100, 95, 90, 85, 80, 78, 79, 82, 86, 88];
    const r = tailRiskLottery(fromCloses(closes), "1d", { bearWindow: 6, reboundK: 3, ddWindow: 20 });
    // t = 9: C 86 vs C_6 = 78 (+10.3 %); previous close 82 < C_{9-6} = 90; dd_8 = 82/100 - 1 = -18 %
    expect(r.bearReboundPrecondition[9]).toBe(true);
    // t = 8: 82 / 80 - 1 = +2.5 % only
    expect(r.bearReboundPrecondition[8]).toBe(false);
    expect(r.bearReboundPrecondition[0]).toBeNull();
    expect(r.bearReboundPrecondition[2]).toBeNull();
    // a rebound with no prior bear (steady uptrend) is false
    const up = tailRiskLottery(fromCloses(Array.from({ length: 40 }, (_, i) => 100 * 1.01 ** i)), "1d", { bearWindow: 6, reboundK: 3 });
    expect(up.bearReboundPrecondition[30]).toBe(false);
  });

  it("is point-in-time and defaults per timeframe", () => {
    const b = ohlc(700, 9);
    const full = tailRiskLottery(b, "1d");
    const head = tailRiskLottery(b.slice(0, 650), "1d");
    for (const key of ["maxReturnMean", "maxReturnPct", "drawdownFromPeak", "ulcerIndex", "bearReboundPrecondition"] as const) expect(head[key]).toEqual(full[key].slice(0, 650));
    const w = tailRiskLottery(ohlc(150, 4), "1w");
    expect(w.maxReturnMean.findIndex((v) => v !== null)).toBe(26);
    expect(w.ulcerIndex.findIndex((v) => v !== null)).toBe(12);
  });
});

describe("TSMOM on weekly bars (Yang-Zhang 20 weeks)", () => {
  it("weekly parameters and the 52-week vol scale", () => {
    expect(TSMOM_PARAMS_1W.INDEX_ETF).toMatchObject({ lookback: 52, skip: 0, targetVol: 0.15, yzWindow: 20, periodsPerYear: 52 });
    expect(TSMOM_PARAMS_1W.SINGLE_STOCK).toMatchObject({ lookback: 48, skip: 4, targetVol: 0.35, yzWindow: 20, periodsPerYear: 52 });
    const bars = ohlc(120, 6, 100, 7 * DAY);
    const t = tsmom(bars, "NVDA", "stock", undefined, "1w");
    expect(t.cls).toBe("SINGLE_STOCK");
    expect(t.tf).toBe("1w");
    expect(t.sigmaAnn).toEqual(yangZhang(bars, 20, 52));
    const i = 100;
    const R = Math.log((bars[i - 4] as Bar).c / (bars[i - 4 - 48] as Bar).c);
    expect(t.ret[i]).toBeCloseTo(R, 12);
    expect(t.trendZ[i]).toBeCloseTo(R / (((t.sigmaAnn[i] as number) / Math.sqrt(52)) * Math.sqrt(48)), 10);
    expect(t.trendZ.findIndex((v) => v !== null)).toBe(52); // lookback 48 + skip 4
    const etf = tsmom(bars, "SPY", "stock", undefined, "1w");
    expect(etf.params.lookback).toBe(52);
    expect(etf.trendZ.findIndex((v) => v !== null)).toBe(52);
  });

  it("equity weights are long-only in [0, 1] while trendZ keeps its sign; crypto keeps [-2, 2]", () => {
    const up = tsmomForClass(fromCloses(Array.from({ length: 120 }, (_, i) => 100 * 1.004 ** i + Math.sin(i) * 0.2)), "INDEX_ETF", "1w");
    expect(nonNull(up.targetWeight).every((w) => w >= 0 && w <= 1)).toBe(true);
    const down = tsmomForClass(fromCloses(Array.from({ length: 120 }, (_, i) => 200 * 0.996 ** i + Math.sin(i) * 0.2)), "SINGLE_STOCK", "1w");
    expect(nonNull(down.trendZ).some((z) => z < 0)).toBe(true);
    expect(nonNull(down.targetWeight).every((w) => w === 0)).toBe(true);
  });

  it("is point-in-time on weekly bars", () => {
    const bars = ohlc(140, 11, 100, 7 * DAY);
    const full = tsmom(bars, "AAPL", "stock", undefined, "1w");
    const head = tsmom(bars.slice(0, 100), "AAPL", "stock", undefined, "1w");
    expect(head.trendZ).toEqual(full.trendZ.slice(0, 100));
    expect(head.targetWeight).toEqual(full.targetWeight.slice(0, 100));
  });
});

describe("spread_arm: causal pair and rolling z-score", () => {
  it("the pair (t-1, t) is stored at t and the z-score reads the past only", () => {
    const bars = ohlc(200, 15);
    const full = spreadArm(bars, 21);
    // perturbing the NEXT bar never changes the value at t
    const t = 120;
    const poked = spreadArm(
      bars.map((b, i) => (i === t + 1 ? { ...b, h: b.h * 1.3, l: b.l * 0.8, c: b.c * 1.1 } : b)),
      21,
    );
    expect(poked.bps[t]).toBe(full.bps[t]);
    expect(poked.arSpreadZ[t]).toBe(full.arSpreadZ[t]);
    expect(poked.bps[t + 1]).not.toBe(full.bps[t + 1]);
    expect(spreadArm(bars.slice(0, 150), 21).arSpreadZ).toEqual(full.arSpreadZ.slice(0, 150));
  });

  it("z-score = (bps - mean) / sd over 63 daily or 26 weekly bars, at least 21 / 12 valid values", () => {
    const bars = ohlc(200, 16);
    const d = spreadArm(bars, 21, "1d");
    const t = 150;
    const w = (d.bps.slice(t - 62, t + 1) as number[]).filter((v) => v !== null);
    const m = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1));
    expect(d.arSpreadZ[t]).toBeCloseTo(((d.bps[t] as number) - m) / sd, 10);
    expect(d.arSpreadZ.findIndex((v) => v !== null)).toBe(21 + 20); // first bps at 21, then 21 valid values
    const wk = spreadArm(bars, 21, "1w");
    expect(wk.arSpreadZ.findIndex((v) => v !== null)).toBe(21 + 11);
    expect(spreadArm(flat(120), 21).arSpreadZ.every((v) => v === null)).toBe(true); // constant bps: deviation below 1e-8
  });
});

describe("ovid: tug z-score and gap-fade extreme", () => {
  // gap up and sold off every session: gapFade = 1 once the first window is complete
  const fade = (n: number): Bar[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: 102, h: 103, l: 99, c: 100, v: 1000 }));
  const calm = (n: number): Bar[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: 100 + i * 0.1, h: 102 + i * 0.1, l: 99 + i * 0.1, c: 101 + i * 0.1, v: 1000 }));

  it("an absolute gap-fade share >= 0.45 is extreme once enough bars are valid; a calm tape is not", () => {
    const r = overnightIntraday(fade(70));
    expect(r.gapFade[69]).toBe(1);
    // 21 valid gapFade values (indices 21..41) are needed
    expect(r.gapFadeExtreme[40]).toBe(false);
    expect(r.gapFadeExtreme[41]).toBe(true);
    expect(r.gapFadeExtreme[69]).toBe(true);
    const c = overnightIntraday(calm(70));
    expect(c.gapFadeExtreme.every((v) => v === false)).toBe(true);
    expect(overnightIntraday(fade(30)).gapFadeExtreme.every((v) => v === false)).toBe(true);
  });

  it("a gap-fade z-score >= 2.5 flags the extreme even below 45 %", () => {
    // 90 calm sessions then a burst of fades: the share stays under 0.45 but jumps far above its own history
    const bars = [...calm(90), ...fade(7)].map((b, i) => ({ ...b, t: T0 + i * DAY }));
    const r = overnightIntraday(bars);
    const hit = r.gapFadeExtreme.findIndex((v, i) => v && (r.gapFade[i] as number) < 0.45);
    expect(hit).toBeGreaterThan(90);
  });

  it("tugZ is the rolling z-score of tug (null while constant) and both are point-in-time", () => {
    const bars = ohlc(220, 17);
    const full = overnightIntraday(bars);
    const t = 200;
    const w = (full.tug.slice(t - 62, t + 1) as number[]).filter((v) => v !== null);
    const m = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1));
    expect(full.tugZ[t]).toBeCloseTo(((full.tug[t] as number) - m) / sd, 10);
    expect(overnightIntraday(fade(120)).tugZ.every((v) => v === null)).toBe(true);
    const head = overnightIntraday(bars.slice(0, 150));
    expect(head.tugZ).toEqual(full.tugZ.slice(0, 150));
    expect(head.gapFadeExtreme).toEqual(full.gapFadeExtreme.slice(0, 150));
    expect(overnightIntraday(bars, 21, "1w").tugZ.findIndex((v) => v !== null)).toBe(21 + 11);
  });
});
