import { describe, expect, it } from "vitest";
import { ts } from "../fixture.test-util";
import type { Bar } from "../types";
import { firstIndex, fromCloses, linear, nonNull, walk } from "./bars.test-util";
import { atrPane, barDelta, cvd, mansfield, moneyFlow, premiumIndex, RVOL_ALERT, RVOL_CLIMAX, rsiPane, rvol, rvolLevel, squeezeMomentum, waveTrend } from "./panes";

const bar = (iso: string, o: number, h: number, l: number, c: number, v: number, tb?: number): Bar => ({ t: ts(iso), o, h, l, c, v, ...(tb === undefined ? {} : { tb }) });
const dayKey = (t: number) => Math.floor(t / 86_400) * 86_400;

describe("CVD", () => {
  it("real delta from Binance taker-buy volume: buy - sell = 2*tb - v, cumulative", () => {
    const b = [bar("2026-11-24T00:00:00Z", 1, 2, 1, 2, 10, 7), bar("2026-11-24T04:00:00Z", 2, 3, 2, 3, 10, 2), bar("2026-11-24T08:00:00Z", 3, 3, 2, 2, 8, 4)];
    const r = cvd(b);
    expect(r.estimated).toBe(false);
    expect(r.values).toEqual([4, 4 - 6, -2 + 0]);
  });

  it("resets by session, week and month (UTC zone) and never by `continuous`", () => {
    const b = [
      bar("2026-11-24T10:00:00Z", 1, 2, 1, 2, 10, 8), // Tue, +6
      bar("2026-11-24T20:00:00Z", 1, 2, 1, 2, 10, 8), // +6
      bar("2026-11-25T10:00:00Z", 1, 2, 1, 2, 10, 8), // Wed
      bar("2026-12-01T10:00:00Z", 1, 2, 1, 2, 10, 8), // next Tue, next ISO week, next month
    ];
    expect(cvd(b, { reset: "continuous" }).values).toEqual([6, 12, 18, 24]);
    expect(cvd(b, { reset: "session" }).values).toEqual([6, 12, 6, 6]);
    expect(cvd(b, { reset: "week" }).values).toEqual([6, 12, 18, 6]);
    expect(cvd(b, { reset: "month" }).values).toEqual([6, 12, 18, 6]);
  });

  it("the ET session starts at midnight New York time, not UTC", () => {
    const b = [bar("2026-11-25T03:00:00Z", 1, 2, 1, 2, 10), bar("2026-11-25T06:00:00Z", 1, 2, 1, 2, 10)]; // 22:00 ET on the 24th, 01:00 ET on the 25th
    const [et, utc] = [cvd(b, { reset: "session", zone: "ET" }).values, cvd(b, { reset: "session", zone: "UTC" }).values];
    expect(et[1]).toBe(10); // close at the high of a 1-2 bar: +v
    expect(utc[1]).toBe(20);
  });

  it("estimated delta (stocks) is labelled and follows the close position in the range", () => {
    const up = bar("2026-11-24T14:30:00Z", 1, 3, 1, 3, 100); // close at high
    const dn = bar("2026-11-24T14:35:00Z", 3, 3, 1, 1, 100); // close at low
    const mid = bar("2026-11-24T14:40:00Z", 1, 3, 1, 2, 100);
    expect(barDelta(up, false)).toBe(100);
    expect(barDelta(dn, false)).toBe(-100);
    expect(barDelta(mid, false)).toBe(0);
    const r = cvd([up, dn]);
    expect(r.estimated).toBe(true);
    expect(r.values).toEqual([100, 0]);
  });

  it("zero volume and flat ranges contribute 0; NaN volume yields null", () => {
    expect(barDelta(bar("2026-01-01T00:00:00Z", 5, 5, 5, 5, 1000), false)).toBe(0);
    expect(barDelta(bar("2026-01-01T00:00:00Z", 1, 3, 1, 3, 0), false)).toBe(0);
    expect(barDelta({ ...bar("2026-01-01T00:00:00Z", 1, 3, 1, 3, 1), v: Number.NaN }, false)).toBeNull();
    expect(cvd([]).values).toEqual([]);
  });

  it("a series where some bars lack taker volume falls back to the estimate for all", () => {
    const b = [bar("2026-11-24T00:00:00Z", 1, 3, 1, 3, 10, 9), bar("2026-11-24T04:00:00Z", 1, 3, 1, 3, 10)];
    expect(cvd(b).estimated).toBe(true);
  });
});

describe("RVOL (20)", () => {
  const vols = (v: number[]): Bar[] => v.map((x, i) => ({ t: i * 86_400, o: 1, h: 1, l: 1, c: 1, v: x }));

  it("is 1 for constant volume, null during warm-up, and excludes the current bar from the average", () => {
    const r = rvol(vols(Array(30).fill(100)));
    expect(firstIndex(r)).toBe(20);
    expect(r[20]).toBe(1);
    const spike = rvol(vols([...Array(25).fill(100), 300]));
    expect(spike.at(-1)).toBe(3);
  });

  it("zero average volume gives null (no division by zero)", () => {
    expect(nonNull(rvol(vols(Array(30).fill(0))))).toHaveLength(0);
    expect(rvol(vols([...Array(20).fill(0), 50]))[20]).toBeNull();
  });

  it("alerts above 1.5x and climax above 2.5x (strict)", () => {
    expect([RVOL_ALERT, RVOL_CLIMAX]).toEqual([1.5, 2.5]);
    expect(rvolLevel(1.5)).toBe("normal");
    expect(rvolLevel(1.51)).toBe("alto");
    expect(rvolLevel(2.5)).toBe("alto");
    expect(rvolLevel(2.51)).toBe("clímax");
    expect(rvolLevel(null)).toBeNull();
  });
});

describe("Mansfield relative strength", () => {
  const stock = fromCloses(walk(120, 4, 50));
  const bench = fromCloses(stock.map((b) => b.c / 2));

  it("is 0 when the stock is a constant multiple of the benchmark", () => {
    const m = mansfield(stock, bench, dayKey, 52);
    expect(firstIndex(m)).toBe(51);
    expect(m.at(-1)).toBeCloseTo(0, 8);
  });

  it("is positive when the stock outperforms its 52-bar average relative strength", () => {
    const flatBench = fromCloses(Array(120).fill(100));
    const rising = fromCloses(linear(120, 100, 200));
    expect(mansfield(rising, flatBench, dayKey).at(-1)!).toBeGreaterThan(0);
    expect(mansfield(fromCloses(linear(120, 200, 100)), flatBench, dayKey).at(-1)!).toBeLessThan(0);
  });

  it("as-of alignment: a weekend crypto bar uses the last benchmark close, no gaps", () => {
    const day = 86_400;
    const crypto: Bar[] = Array.from({ length: 10 }, (_, i) => ({ t: ts("2026-11-20T00:00:00Z") + i * day, o: 1, h: 1, l: 1, c: 100 + i, v: 1 })); // every day
    const spy: Bar[] = [0, 3, 4, 5, 6, 7].map((k) => ({ t: ts("2026-11-20T00:00:00Z") + k * day, o: 1, h: 1, l: 1, c: 400, v: 1 })); // weekdays only
    const m = mansfield(crypto, spy, dayKey, 3);
    expect(nonNull(m)).toHaveLength(8); // all bars from the 3rd on, weekends included
  });

  it("short series, missing benchmark and zero benchmark prices yield nulls, not errors", () => {
    expect(nonNull(mansfield(stock.slice(0, 10), bench, dayKey))).toHaveLength(0);
    expect(nonNull(mansfield(stock, [], dayKey))).toHaveLength(0);
    expect(nonNull(mansfield(stock, fromCloses(Array(120).fill(0)), dayKey))).toHaveLength(0);
  });
});

describe("Coinbase premium index", () => {
  it("is the percentage gap Coinbase vs Binance on matching periods", () => {
    const bn = fromCloses([100, 200, 300]);
    const cb = fromCloses([101, 200, 297]);
    const p = premiumIndex(bn, cb, dayKey);
    expect(p[0]).toBeCloseTo(1, 10);
    expect(p[1]).toBe(0);
    expect(p[2]).toBeCloseTo(-1, 10);
  });

  it("missing Coinbase candles give null", () => {
    expect(premiumIndex(fromCloses([100, 200]), fromCloses([100]), dayKey)).toEqual([0, null]);
    expect(premiumIndex([], [], dayKey)).toEqual([]);
  });
});

describe("Squeeze Momentum (LazyBear)", () => {
  it("flags the squeeze when Bollinger sits inside Keltner (constant closes, wide ranges)", () => {
    const s = squeezeMomentum(fromCloses(Array(60).fill(100), { spread: 2 }));
    expect(s.state.at(-1)).toBe("on");
    expect(s.state[5]).toBeNull();
  });

  it("momentum is positive and rising (lime) in an accelerating uptrend, negative and falling (red) in a downtrend", () => {
    const up = squeezeMomentum(fromCloses(linear(80, 100, 200).map((x, i) => x + i * i * 0.02)));
    expect(up.val.at(-1)!).toBeGreaterThan(0);
    expect(up.color.at(-1)).toBe("lime");
    const dn = squeezeMomentum(fromCloses(linear(80, 200, 100).map((x, i) => x - i * i * 0.02)));
    expect(dn.color.at(-1)).toBe("red");
  });

  it("a wave shows all four momentum colours", () => {
    const wave = Array.from({ length: 200 }, (_, i) => 100 + 20 * Math.sin(i / 6));
    const colors = new Set(squeezeMomentum(fromCloses(wave)).color);
    for (const c of ["lime", "green", "red", "maroon"]) expect(colors.has(c as "lime"), c).toBe(true);
  });

  it("short series and zero-range flat series do not throw", () => {
    expect(nonNull(squeezeMomentum(fromCloses([1, 2, 3])).val)).toHaveLength(0);
    const flat = squeezeMomentum(fromCloses(Array(60).fill(10), { spread: 0 }));
    expect(flat.val.at(-1)).toBe(0);
    expect(flat.state.at(-1)).toBe("none");
  });
});

describe("WaveTrend + Money Flow", () => {
  it("warms up deterministically: wt1 from bar 36, wt2 from bar 39 (needs only its own timeframe)", () => {
    const w = waveTrend(fromCloses(walk(120, 2)));
    expect(firstIndex(w.wt1)).toBe(36);
    expect(firstIndex(w.wt2)).toBe(39);
  });

  it("is stable on the few bars of 1M/3M charts: null until warm, never NaN", () => {
    const w = waveTrend(fromCloses(walk(30, 2)));
    expect(nonNull(w.wt1)).toHaveLength(0);
    const monthly = waveTrend(fromCloses(walk(60, 3)));
    for (const v of nonNull(monthly.wt1)) expect(Number.isFinite(v)).toBe(true);
  });

  it("a flat series gives 0 (no division by zero)", () => {
    const w = waveTrend(fromCloses(Array(80).fill(50), { spread: 0 }));
    expect(w.wt1.at(-1)).toBe(0);
    expect(w.hist.at(-1)).toBe(0);
  });

  it("a cycle produces both bullish and bearish crosses", () => {
    const wave = Array.from({ length: 300 }, (_, i) => 100 + 15 * Math.sin(i / 8));
    const x = new Set(waveTrend(fromCloses(wave)).cross);
    expect(x.has("up") && x.has("down")).toBe(true);
  });

  it("money flow: 75 for bars that close at 3/4 of... half of range up; 0 for flat bars", () => {
    const b = Array.from({ length: 80 }, (_, i) => ({ t: i, o: 10, h: 12, l: 8, c: 12, v: 1 })); // (12-10)/(12-8)=0.5 * 150
    expect(moneyFlow(b).at(-1)).toBe(75);
    expect(moneyFlow(fromCloses(Array(80).fill(5), { spread: 0 })).at(-1)).toBe(0);
    expect(nonNull(moneyFlow(b.slice(0, 30)))).toHaveLength(0);
  });
});

describe("RSI pane and regular divergences", () => {
  // High/low hug the close (no open-to-close envelope) so a pivot's low is its own close - 0.1.
  const withSpread = (c: number[]): Bar[] => c.map((x, i) => ({ t: i * 86_400, o: x, h: x + 0.1, l: x - 0.1, c: x, v: 1000 }));

  it("bullish: lower price low with a higher RSI low", () => {
    const c = [...linear(30, 100, 70), ...linear(10, 72, 82), ...linear(30, 81, 69), ...linear(8, 70, 78)];
    const p = rsiPane(withSpread(c));
    const bull = p.divergences.filter((d) => d.kind === "bullish");
    expect(bull).toHaveLength(1);
    expect(bull[0]!.confirmedIndex).toBe(bull[0]!.toIndex + 5);
    expect(p.divergences.every((d) => d.confirmedIndex <= c.length - 1)).toBe(true);
  });

  it("bearish: higher price high with a lower RSI high", () => {
    const c = [...linear(30, 100, 130), ...linear(10, 128, 118), ...linear(30, 119, 131), ...linear(8, 130, 122)];
    const bear = rsiPane(withSpread(c)).divergences.filter((d) => d.kind === "bearish");
    expect(bear).toHaveLength(1);
  });

  it("no divergence on monotone or flat series, and none on short series", () => {
    expect(rsiPane(withSpread(linear(100, 1, 100))).divergences).toEqual([]);
    expect(rsiPane(withSpread(Array(100).fill(10))).divergences).toEqual([]);
    expect(rsiPane(withSpread([1, 2, 3])).divergences).toEqual([]);
  });

  it("ignores pivot pairs further apart than maxGap", () => {
    const c = [...linear(30, 100, 70), ...linear(40, 72, 82), ...linear(30, 81, 69), ...linear(8, 70, 78)];
    expect(rsiPane(withSpread(c), { maxGap: 20 }).divergences).toEqual([]);
  });

  it("returns the RSI and its SMA aligned to the bars", () => {
    const p = rsiPane(withSpread(walk(100, 6)));
    expect(p.rsi).toHaveLength(100);
    expect(firstIndex(p.rsi)).toBe(14);
    expect(firstIndex(p.ma)).toBe(27);
  });
});

describe("ATR pane", () => {
  it("gives ATR in price units and as % of close; NaN close gives null %", () => {
    const b = fromCloses(walk(60, 8, 200), { spread: 1 });
    const { abs, pct } = atrPane(b);
    expect(pct.at(-1)).toBeCloseTo((abs.at(-1)! / b.at(-1)!.c) * 100, 10);
    const bad = [...b];
    bad[59] = { ...bad[59]!, c: Number.NaN };
    expect(atrPane(bad).pct[59]).toBeNull();
    expect(atrPane([]).abs).toEqual([]);
  });
});
