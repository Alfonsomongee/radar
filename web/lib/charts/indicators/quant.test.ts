import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { anchoredVwap } from "./avwap";
import { fromCloses, hug, lcg, nonNull } from "./bars.test-util";
import { donchian, donchianDefaultN } from "./donchian";
import { abnormalDvolIlliq, spreadArm } from "./liquidity";
import { overnightIntraday } from "./overnight";
import { periodsPerYear, rollingRank } from "./quant-common";
import { ewmaVolFinch, TSMOM_PARAMS, tsmom, tsmomClass } from "./tsmom";
import { garmanKlass, volRegime, yangZhang } from "./vol-regime";

const DAY = 86_400;
const T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;

/** Random OHLC bars with gaps: open = previous close x exp(gap), high/low always envelope open and close. */
function ohlc(n: number, seed = 5, start = 100): Bar[] {
  const r = lcg(seed);
  const out: Bar[] = [];
  let prev = start;
  for (let i = 0; i < n; i++) {
    const o = prev * Math.exp((r() - 0.5) * 0.02);
    const c = o * Math.exp((r() - 0.5) * 0.03);
    const h = Math.max(o, c) * Math.exp(r() * 0.01);
    const l = Math.min(o, c) * Math.exp(-r() * 0.01);
    out.push({ t: T0 + i * DAY, o, h, l, c, v: 1_000_000 * (0.5 + r()) });
    prev = c;
  }
  return out;
}
const flat = (n: number, p = 100): Bar[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: p, h: p, l: p, c: p, v: 1000 }));
const finite = (s: (number | null)[]) => nonNull(s).every((x) => Number.isFinite(x));
const sample = (w: number[]) => {
  const m = w.reduce((a, b) => a + b, 0) / w.length;
  return w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1);
};

describe("rollingRank / periodsPerYear", () => {
  it("ranks the last value among the trailing window and needs a minimum of valid values", () => {
    expect(rollingRank([1, 2, 3, 4, 5], 5, 3)).toEqual([null, null, 100, 100, 100]);
    expect(rollingRank([5, 4, 3, 2, 1], 5, 3)[4]).toBeCloseTo(20, 9);
    expect(rollingRank([1, null, 3], 3, 2)).toEqual([null, null, 100]);
  });
  it("annualisation follows the calendar of each market", () => {
    expect(periodsPerYear("stock", "1d")).toBe(252);
    expect(periodsPerYear("crypto", "1d")).toBe(365);
    expect(periodsPerYear("stock", "1w")).toBe(52);
    expect(periodsPerYear("stock", "5m")).toBe(252 * 78);
    expect(periodsPerYear("crypto", "4h")).toBe(365 * 6);
  });
});

describe("Yang-Zhang volatility", () => {
  const n = 21;
  const ppy = 252;
  const bars = ohlc(120);
  const reference = (t: number) => {
    const o: number[] = [];
    const c: number[] = [];
    let rs = 0;
    for (let i = t - n + 1; i <= t; i++) {
      const b = bars[i] as Bar;
      const oi = Math.log(b.o / (bars[i - 1] as Bar).c);
      const ci = Math.log(b.c / b.o);
      const u = Math.log(b.h / b.o);
      const d = Math.log(b.l / b.o);
      o.push(oi);
      c.push(ci);
      rs += u * (u - ci) + d * (d - ci);
    }
    const k = 0.34 / (1.34 + (n + 1) / (n - 1));
    return Math.sqrt(ppy * Math.max(0, sample(o) + k * sample(c) + (1 - k) * (rs / n)));
  };

  it("matches an independent evaluation of the published formula (sample variances, RS mean over n)", () => {
    const s = yangZhang(bars, n, ppy);
    for (const t of [21, 40, 77, 119]) expect(s[t]).toBeCloseTo(reference(t), 10);
  });

  it("warm-up is null until n + 1 bars exist; a short series is all null", () => {
    const s = yangZhang(bars, n, ppy);
    expect(s.slice(0, n).every((x) => x === null)).toBe(true);
    expect(s[n]).not.toBeNull();
    expect(yangZhang(bars.slice(0, n), n, ppy).every((x) => x === null)).toBe(true);
    expect(yangZhang([], n, ppy)).toEqual([]);
    expect(yangZhang(bars, 1, ppy).every((x) => x === null)).toBe(true); // N >= 2
  });

  it("a flat series has zero volatility and high === low bars do not break it", () => {
    expect(nonNull(yangZhang(flat(40), n, ppy)).every((x) => x === 0)).toBe(true);
    const hl = fromCloses(Array.from({ length: 40 }, (_, i) => 100 + (i % 3)), { spread: 0 });
    expect(finite(yangZhang(hl, n, ppy))).toBe(true);
  });

  it("a non-positive price nulls every window that contains it, and nothing is NaN", () => {
    const bad = bars.map((b, i) => (i === 60 ? { ...b, c: 0 } : b));
    const s = yangZhang(bad, n, ppy);
    expect(s[60]).toBeNull();
    expect(s[61]).toBeNull(); // its open uses the zero close
    expect(s[60 + n + 1]).not.toBeNull();
    expect(finite(s)).toBe(true);
  });

  it("is point-in-time: appending bars never changes an earlier value", () => {
    const full = yangZhang(bars, n, ppy);
    const head = yangZhang(bars.slice(0, 70), n, ppy);
    expect(head).toEqual(full.slice(0, 70));
  });
});

describe("Garman-Klass volatility", () => {
  it("equals the closed form on identical bars (H/L = e^0.1, C = O)", () => {
    const b: Bar = { t: 0, o: 100, h: 100 * Math.exp(0.1), l: 100, c: 100, v: 1 };
    const bars = Array.from({ length: 30 }, (_, i) => ({ ...b, t: i }));
    const s = garmanKlass(bars, 21, 252 * 78);
    expect(s[20]).toBeCloseTo(Math.sqrt(252 * 78 * 0.005), 10);
    expect(s[19]).toBeNull();
  });
  it("volume 0, a flat bar and a non-positive price are all safe", () => {
    const bars = ohlc(40).map((b, i) => (i === 10 ? { ...b, v: 0 } : i === 11 ? { ...b, h: b.o, l: b.o, c: b.o } : b));
    expect(finite(garmanKlass(bars, 21, 252))).toBe(true);
    const neg = ohlc(40).map((b, i) => (i === 25 ? { ...b, l: -1 } : b));
    expect(garmanKlass(neg, 21, 252)[30]).toBeNull();
    expect(garmanKlass(neg, 21, 252)[25]).toBeNull();
  });
});

describe("volRegime picks the estimator by timeframe", () => {
  const bars = ohlc(300);
  it("YZ on 1D or longer (21 stocks / 30 crypto), GK intraday (21 stocks / 24 crypto), with the percentile", () => {
    const d = volRegime(bars, { tf: "1d", kind: "stock" });
    expect(d).toMatchObject({ estimator: "YZ", n: 21, periodsPerYear: 252 });
    expect(volRegime(bars, { tf: "1d", kind: "crypto" })).toMatchObject({ estimator: "YZ", n: 30, periodsPerYear: 365 });
    expect(volRegime(bars, { tf: "1w", kind: "stock" })).toMatchObject({ estimator: "YZ", periodsPerYear: 52 });
    expect(volRegime(bars, { tf: "5m", kind: "stock" })).toMatchObject({ estimator: "GK", n: 21, periodsPerYear: 252 * 78 });
    expect(volRegime(bars, { tf: "4h", kind: "crypto" })).toMatchObject({ estimator: "GK", n: 24, periodsPerYear: 365 * 6 });
    const p = nonNull(d.pct);
    expect(p.length).toBeGreaterThan(100);
    expect(p.every((x) => x >= 0 && x <= 100)).toBe(true);
    expect(d.pct[d.values.findIndex((x) => x !== null)]).toBeNull(); // not enough history for a percentile yet
  });
  it("a short series is all null", () => {
    expect(volRegime(bars.slice(0, 10), { tf: "1d", kind: "stock" }).values.every((x) => x === null)).toBe(true);
  });
});

describe("overnight / intraday decomposition", () => {
  const mk = (on: number, id: number, n: number): Bar[] => {
    const out: Bar[] = [];
    let prev = 100;
    for (let i = 0; i < n; i++) {
      const o = prev * Math.exp(on);
      const c = o * Math.exp(id);
      out.push({ t: T0 + i * DAY, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 });
      prev = c;
    }
    return out;
  };
  it("log returns, rolling sums and cumulative sums add up", () => {
    const r = overnightIntraday(mk(0.01, -0.004, 40));
    expect(r.on[0]).toBeNull();
    expect(r.id[0]).toBeCloseTo(-0.004, 12);
    expect(r.on[5]).toBeCloseTo(0.01, 12);
    expect(r.onSum[20]).toBeNull();
    expect(r.onSum[21]).toBeCloseTo(0.21, 10);
    expect(r.idSum[21]).toBeCloseTo(-0.084, 10);
    expect(r.onCum[39]).toBeCloseTo(0.39, 10);
    expect(r.idCum[39]).toBeCloseTo(-0.156, 10); // starts at the first bar with both returns
  });
  it("tug-of-war counts opposite signs; the gap fade only gap-up/sell-off sessions", () => {
    const fade = overnightIntraday(mk(0.01, -0.004, 40));
    expect([fade.tug[30], fade.gapFade[30]]).toEqual([1, 1]);
    const dip = overnightIntraday(mk(-0.01, 0.004, 40)); // gap down, bought: opposite but not a gap-up fade
    expect([dip.tug[30], dip.gapFade[30]]).toEqual([1, 0]);
    const trend = overnightIntraday(mk(0.01, 0.004, 40));
    expect([trend.tug[30], trend.gapFade[30]]).toEqual([0, 0]);
    const zero = overnightIntraday(flat(40));
    expect([zero.tug[30], zero.onSum[30]]).toEqual([0, 0]);
  });
  it("a non-positive price breaks only the windows around it; a short series is all null", () => {
    const bars = mk(0.01, 0.002, 60).map((b, i) => (i === 30 ? { ...b, o: 0 } : b));
    const r = overnightIntraday(bars);
    expect(r.on[30]).toBeNull();
    expect(r.id[30]).toBeNull();
    expect(r.onSum[40]).toBeNull();
    expect(r.onSum[52]).not.toBeNull();
    expect(overnightIntraday(mk(0.01, 0.002, 10)).onSum.every((x) => x === null)).toBe(true);
    expect(finite(r.tug)).toBe(true);
  });
});

describe("abnormal dollar volume + Amihud", () => {
  it("dollar volume skips non-positive volume or close", () => {
    const bars = ohlc(10).map((b, i) => (i === 3 ? { ...b, v: 0 } : i === 4 ? { ...b, c: 0 } : b));
    const r = abnormalDvolIlliq(bars);
    expect([r.dvol[3], r.dvol[4]]).toEqual([null, null]);
    expect(r.dvol[5]).toBeCloseTo((bars[5] as Bar).c * (bars[5] as Bar).v, 6);
  });
  it("eta is the log innovation against the 5 previous bars (strictly lagged)", () => {
    const bars = fromCloses(Array(30).fill(100)).map((b, i) => (i === 20 ? { ...b, v: b.v * Math.E } : b));
    const r = abnormalDvolIlliq(bars);
    expect(r.eta[4]).toBeNull();
    expect(r.eta[10]).toBeCloseTo(0, 12);
    expect(r.eta[20]).toBeCloseTo(1, 12); // ln(e x D) - ln(D)
    expect(r.eta[21]).toBeCloseTo(-1 / 5, 12); // the spike is now one of the five lagged bars
    expect(r.highTurnoverAlert[20]).toBe(true);
    expect(r.highTurnoverAlert[12]).toBe(false);
  });
  it("the percentile alert fires from the 80th percentile on", () => {
    const bars = fromCloses(Array(60).fill(100)).map((b, i) => ({ ...b, v: 1000 + i })); // rising volume: always at the top of its window
    const r = abnormalDvolIlliq(bars);
    expect(r.volPct[59]).toBe(100);
    expect(r.highTurnoverAlert[59]).toBe(true);
    expect(r.volPct[10]).toBeNull();
  });
  it("Amihud is the mean of |return| / dollar volume and logIlliq scales it by 1e9", () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 * 1.01 ** i);
    const bars = fromCloses(closes, { volume: 10_000 }).map((b) => b);
    const r = abnormalDvolIlliq(bars);
    const t = 30;
    let s = 0;
    for (let i = t - 20; i <= t; i++) s += Math.abs(closes[i]! / closes[i - 1]! - 1) / (closes[i]! * 10_000);
    expect(r.illiq[t]).toBeCloseTo(s / 21, 14);
    expect(r.logIlliq[t]).toBeCloseTo(Math.log((s / 21) * 1e9), 10);
    expect(r.illiq[19]).toBeNull();
  });
  it("zero-volume bars are excluded from the average and an all-zero series stays null", () => {
    const bars = fromCloses(Array.from({ length: 40 }, (_, i) => 100 + i)).map((b, i) => (i % 3 === 0 ? { ...b, v: 0 } : b));
    const r = abnormalDvolIlliq(bars);
    expect(r.illiq[30]).not.toBeNull(); // 14 valid bars of 21 is enough...
    const sparse = abnormalDvolIlliq(fromCloses(Array.from({ length: 40 }, (_, i) => 100 + i)).map((b, i) => (i % 5 === 0 ? b : { ...b, v: 0 })));
    expect(sparse.illiq[30]).toBeNull(); // ...but 4 valid bars is not
    const dead = abnormalDvolIlliq(fromCloses(Array(40).fill(100), { volume: 0 }));
    expect(dead.illiq.every((x) => x === null)).toBe(true);
    expect(dead.eta.every((x) => x === null)).toBe(true);
    expect(finite(r.illiqZ)).toBe(true);
  });
  it("a flat price has no impact (ILLIQ 0, log undefined) and a constant logIlliq has no z-score", () => {
    const r = abnormalDvolIlliq(fromCloses(Array(100).fill(100)));
    expect(r.illiq[50]).toBe(0);
    expect(r.logIlliq[50]).toBeNull();
    const geo = abnormalDvolIlliq(fromCloses(Array.from({ length: 120 }, (_, i) => 100 * 1.01 ** i), { volume: 1 }));
    expect(nonNull(geo.illiqZ).every((x) => Number.isFinite(x))).toBe(true);
  });
  it("is point-in-time", () => {
    const bars = ohlc(200);
    const full = abnormalDvolIlliq(bars);
    const head = abnormalDvolIlliq(bars.slice(0, 120));
    expect(head.eta).toEqual(full.eta.slice(0, 120));
    expect(head.illiqZ).toEqual(full.illiqZ.slice(0, 120));
    expect(head.volPct).toEqual(full.volPct.slice(0, 120));
  });
});

describe("Abdi-Ranaldo spread (consistent version)", () => {
  const bars = ohlc(150);
  const w = 21;
  const x = (i: number) => {
    const a = bars[i - 1] as Bar;
    const b = bars[i] as Bar;
    const c = Math.log(a.c);
    return 4 * (c - (Math.log(a.h) + Math.log(a.l)) / 2) * (c - (Math.log(b.h) + Math.log(b.l)) / 2);
  };
  it("averages x over the window BEFORE the square root and truncation", () => {
    const r = spreadArm(bars, w);
    for (const t of [21, 60, 149]) {
      let s = 0;
      for (let i = t - w + 1; i <= t; i++) s += x(i);
      expect(r.spread[t]).toBeCloseTo(Math.sqrt(Math.max(0, s / w)), 14);
      expect(r.bps[t]).toBeCloseTo((r.spread[t] as number) * 10_000, 10);
    }
    expect(r.spread[w - 1]).toBeNull();
    expect(r.spread[w]).not.toBeNull();
  });
  it("a negative window mean is floored at 0 only after averaging", () => {
    // every close sits above its own bar's mid-range but below the NEXT bar's mid-range (a steep staircase): every x term is negative
    const alt: Bar[] = Array.from({ length: 40 }, (_, i) => ({ t: i, o: 100 + 5 * i, h: 102 + 5 * i, l: 98 + 5 * i, c: 101 + 5 * i, v: 1 }));
    const r = spreadArm(alt, 21);
    expect(r.spread[30]).toBe(0);
    expect(r.spread[30]).not.toBeNaN();
  });
  it("flat series, high === low, short series and non-positive prices", () => {
    expect(nonNull(spreadArm(flat(40), w).bps).every((v) => v === 0)).toBe(true);
    expect(spreadArm(bars.slice(0, w), w).spread.every((v) => v === null)).toBe(true);
    const bad = bars.map((b, i) => (i === 50 ? { ...b, l: 0 } : b));
    const r = spreadArm(bad, w);
    expect(r.spread[55]).toBeNull();
    expect(r.spread[50 + w + 1]).not.toBeNull();
    expect(finite(r.spread)).toBe(true);
  });
  it("is point-in-time and ranks itself against its own history", () => {
    const full = spreadArm(bars, w);
    expect(spreadArm(bars.slice(0, 90), w).spread).toEqual(full.spread.slice(0, 90));
    expect(nonNull(full.pct).every((p) => p >= 0 && p <= 100)).toBe(true);
  });
});

describe("Donchian + proximity to the high", () => {
  const closes = [10, 11, 12, 11, 10, 11, 12, 13, 14, 13, 12, 11, 10, 9, 10];
  const bars = hug(closes, 0.5);
  it("the channel covers the N PREVIOUS bars only", () => {
    const d = donchian(bars, 5);
    expect(d.upper[4]).toBeNull();
    expect(d.upper[5]).toBe(Math.max(...bars.slice(0, 5).map((b) => b.h)));
    expect(d.lower[5]).toBe(Math.min(...bars.slice(0, 5).map((b) => b.l)));
    expect(d.mid[5]).toBe(((d.upper[5] as number) + (d.lower[5] as number)) / 2);
  });
  it("breakout is +1 above the channel, -1 below, 0 inside; the breaking bar does not widen its own channel", () => {
    const d = donchian(bars, 5);
    expect(d.breakout[7]).toBe(1); // 13 closes above the previous five highs (max 12.5)
    expect(d.upper[7]).toBe(12.5);
    expect(d.breakout[6]).toBe(0);
    expect(d.breakout[13]).toBe(-1); // 9 closes below the previous five lows
    expect(d.breakout[3]).toBeNull();
  });
  it("proximity GH = close / N-bar high, within (0, 1], and 1 when the close is the high", () => {
    const d = donchian(bars, 5);
    expect(d.gh[3]).toBeNull();
    expect(nonNull(d.gh).every((g) => g > 0 && g <= 1)).toBe(true);
    const at = donchian([{ t: 0, o: 1, h: 2, l: 1, c: 2, v: 1 }, { t: 1, o: 2, h: 3, l: 2, c: 3, v: 1 }], 2);
    expect(at.gh[1]).toBe(1);
    expect(d.gh[8]).toBeCloseTo(14 / 14.5, 12);
  });
  it("flat series, short series, non-positive close", () => {
    const f = donchian(flat(30), 5);
    expect(f.breakout[10]).toBe(0);
    expect(f.gh[10]).toBe(1);
    expect(donchian(bars.slice(0, 3), 5).upper.every((v) => v === null)).toBe(true);
    const bad = donchian(bars.map((b, i) => (i === 9 ? { ...b, c: 0 } : b)), 5);
    expect(bad.gh[9]).toBeNull();
    expect(finite(bad.gh)).toBe(true);
  });
  it("default windows: 252 daily / 52 weekly stock bars, 20 for crypto", () => {
    expect(donchianDefaultN("stock", "1d")).toBe(252);
    expect(donchianDefaultN("stock", "1w")).toBe(52);
    expect(donchianDefaultN("crypto", "1d")).toBe(20);
  });
  it("is point-in-time", () => {
    const full = donchian(bars, 5);
    const head = donchian(bars.slice(0, 10), 5);
    expect(head.upper).toEqual(full.upper.slice(0, 10));
    expect(head.gh).toEqual(full.gh.slice(0, 10));
    expect(head.breakout).toEqual(full.breakout.slice(0, 10));
  });
});

describe("TSMOM with Finch EWMA volatility", () => {
  it("asset classes and their parameters", () => {
    expect(tsmomClass("SPY", "stock")).toBe("INDEX_ETF");
    expect(tsmomClass("SMH", "stock")).toBe("INDEX_ETF");
    expect(tsmomClass("NVDA", "stock")).toBe("SINGLE_STOCK");
    expect(tsmomClass("BTCUSDT", "crypto")).toBe("CRYPTO");
    expect(TSMOM_PARAMS.SINGLE_STOCK).toMatchObject({ lookback: 231, skip: 21, volCom: 60, periodsPerYear: 252, targetVol: 0.35 });
    expect(TSMOM_PARAMS.INDEX_ETF).toMatchObject({ lookback: 252, skip: 0, volCom: 60, targetVol: 0.15 });
    expect(TSMOM_PARAMS.CRYPTO).toMatchObject({ lookback: 28, skip: 0, volCom: 30, periodsPerYear: 365, targetVol: 0.4 });
    for (const sym of ["VTI", "VOO", "XLK", "XLF", "XLRE"]) expect(tsmomClass(sym, "stock")).toBe("INDEX_ETF");
    expect(tsmomClass("XLNX", "stock")).toBe("SINGLE_STOCK");
  });

  it("seeds with the sample variance of the first volCom returns and then follows Finch's recursion with the unbiasedness factor", () => {
    const rets = [0.01, -0.02, 0.015, 0.005, -0.01, 0.02, -0.005];
    const closes = [100];
    for (const r of rets) closes.push((closes[closes.length - 1] as number) * Math.exp(r));
    const volCom = 4;
    const out = ewmaVolFinch(closes, volCom, 252);
    expect(out.slice(0, 4).every((x) => x === null)).toBe(true); // first output at t0 = volCom
    const seed = rets.slice(0, 4);
    let mean = seed.reduce((a, b) => a + b, 0) / 4;
    let v = sample(seed);
    expect(out[4]).toBeCloseTo(Math.sqrt(252 * v), 12);
    const alpha = 1 / (volCom + 1);
    for (let t = 5; t <= 7; t++) {
      const diff = (rets[t - 1] as number) - mean;
      mean += alpha * diff;
      v = (1 - alpha) * (v + alpha * diff * diff);
      expect(out[t]).toBeCloseTo(Math.sqrt(252 * v * ((2 - alpha) / (2 - 2 * alpha))), 12);
    }
  });

  it("converges to the true volatility of an alternating +-1 % return stream", () => {
    const closes = [100];
    for (let i = 0; i < 600; i++) closes.push((closes[i] as number) * Math.exp(i % 2 === 0 ? 0.01 : -0.01));
    const out = ewmaVolFinch(closes, 60, 252);
    expect(out[600]).toBeGreaterThan(0.01 * Math.sqrt(252) * 0.97);
    expect(out[600]).toBeLessThan(0.01 * Math.sqrt(252) * 1.03);
  });

  it("flat series -> zero volatility and no z-score; short series -> null; a non-positive close restarts the seed", () => {
    expect(ewmaVolFinch(Array(100).fill(50), 10, 252)[99]).toBe(0);
    const t = tsmom(flat(300), "NVDA", "stock");
    expect(t.trendZ.every((x) => x === null)).toBe(true);
    expect(tsmom(ohlc(50), "NVDA", "stock").trendZ.every((x) => x === null)).toBe(true);
    const closes = Array.from({ length: 100 }, (_, i) => 100 + Math.sin(i) * 3);
    closes[50] = 0;
    const o = ewmaVolFinch(closes, 10, 252);
    expect(o[50]).toBeNull();
    expect(o[51]).toBeNull();
    expect(o[60]).toBeNull(); // 10 valid returns needed again: r52..r61 -> first value at index 61
    expect(o[61]).not.toBeNull();
  });

  it("the signal is the horizon log-return (skipping the latest bars) over the horizon volatility; equities are long-only in [0, 1], crypto keeps [-2, 2]", () => {
    const bars = ohlc(120, 9);
    const p = { lookback: 30, skip: 5, volCom: 10 };
    const t = tsmom(bars, "XYZ", "stock", p);
    const i = 100;
    const R = Math.log((bars[i - 5] as Bar).c / (bars[i - 35] as Bar).c);
    expect(t.ret[i]).toBeCloseTo(R, 12);
    const s = t.sigmaAnn[i] as number;
    expect(t.trendZ[i]).toBeCloseTo(R / ((s / Math.sqrt(252)) * Math.sqrt(30)), 10);
    expect(t.targetWeight[i] as number).toBeGreaterThanOrEqual(0);
    expect(t.targetWeight[i] as number).toBeLessThanOrEqual(1);
    expect(t.ret[34]).toBeNull();
    expect(t.ret[35]).not.toBeNull();
    // a very quiet market would ask for huge leverage: the equity cap of 1 holds (long-only, unlevered)
    const calm = tsmom(fromCloses(Array.from({ length: 200 }, (_, k) => 100 * 1.0001 ** k), { spread: 0.001 }), "XYZ", "stock", p);
    expect(nonNull(calm.targetWeight).every((w) => w >= 0 && w <= 1)).toBe(true);
    expect(calm.targetWeight[199]).toBe(1);
    // a falling stock gets weight 0 (never short), but its signed trendZ stays negative
    const downBars = fromCloses(Array.from({ length: 200 }, (_, k) => 100 * 0.999 ** k + Math.sin(k) * 0.01), { spread: 0.001 });
    const down = tsmom(downBars, "XYZ", "stock", p);
    expect(down.targetWeight[199]).toBe(0);
    expect(down.trendZ[199] as number).toBeLessThan(0);
    // crypto: symmetric cap of 2 and a short weight is allowed
    const cryptoDown = tsmom(downBars, "BTCUSDT", "crypto", { lookback: 30, skip: 5, volCom: 10 });
    expect(cryptoDown.targetWeight[199] as number).toBeLessThan(0);
    expect(nonNull(cryptoDown.targetWeight).every((w) => Math.abs(w) <= 2)).toBe(true);
  });

  it("is point-in-time", () => {
    const bars = ohlc(300, 4);
    const full = tsmom(bars, "NVDA", "stock");
    const head = tsmom(bars.slice(0, 280), "NVDA", "stock");
    expect(head.trendZ).toEqual(full.trendZ.slice(0, 280));
    expect(head.sigmaAnn).toEqual(full.sigmaAnn.slice(0, 280));
  });
});

describe("Anchored VWAP volume guard", () => {
  it("ignores bars with volume <= 0: null while the accumulated volume is 0, no NaN from the square root", () => {
    const bars = fromCloses(Array.from({ length: 12 }, (_, i) => 100 + i)).map((b, i) => (i < 4 ? { ...b, v: 0 } : b));
    const a = anchoredVwap(bars, 0);
    expect(a.vwap.slice(0, 4)).toEqual([null, null, null, null]);
    expect(a.upper2.slice(0, 4)).toEqual([null, null, null, null]);
    expect(a.vwap[4]).not.toBeNull();
    expect(finite(a.vwap) && finite(a.upper1) && finite(a.lower2)).toBe(true);
    const negative = anchoredVwap(bars.map((b, i) => (i === 6 ? { ...b, v: -5 } : b)), 4);
    expect(negative.vwap[6]).toBeNull();
    expect(negative.vwap[7]).not.toBeNull();
  });
  it("an all-zero-volume series never produces a value", () => {
    const a = anchoredVwap(fromCloses(Array(10).fill(100), { volume: 0 }), 2);
    expect(a.vwap.every((x) => x === null)).toBe(true);
  });
  it("a zero-volume bar after the accumulation started keeps the line (its weight is 0) and the bands stay finite", () => {
    const bars = fromCloses([100, 101, 102, 103, 104]).map((b, i) => (i === 3 ? { ...b, v: 0 } : b));
    const a = anchoredVwap(bars, 0);
    expect(a.vwap[3]).toBeCloseTo(a.vwap[2] as number, 12);
    expect(finite(a.upper1)).toBe(true);
  });
});
