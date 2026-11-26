import { describe, expect, it } from "vitest";
import type { IndicatorId } from "./chart-state";
import { computeIndicators } from "./compute";
import { fromCloses, linear, walk } from "./indicators/bars.test-util";
import { buildReadouts } from "./readouts";

const mk = (c: number[], ids: IndicatorId[]) => {
  const bars = fromCloses(c);
  return { bars, c: computeIndicators({ bars, tf: "1d", kind: "stock", active: new Set(ids), cvd: "continuous", ats: 2, bench: null, coinbase: null }) };
};

describe("buildReadouts", () => {
  it("nothing active, nothing shown", () => {
    const { bars, c } = mk(walk(100, 1), []);
    expect(buildReadouts(bars, c, 99)).toEqual([]);
  });

  it("reads slope arrows for the ribbon in a rising market", () => {
    const { bars, c } = mk(linear(260, 100, 200), ["sma50", "sma200"]);
    const r = buildReadouts(bars, c, 259);
    expect(r.map((x) => x.id)).toEqual(["sma50", "sma200"]);
    expect(r[0]).toMatchObject({ tone: "up" });
    expect(r[0]?.value).toContain("▲");
  });

  it("omits indicators that are still warming up at that bar", () => {
    const { bars, c } = mk(linear(260, 100, 200), ["sma200", "rsi"]);
    expect(buildReadouts(bars, c, 100).map((x) => x.id)).toEqual(["rsi"]);
  });

  it("Bandwidth gets its compression/expansion state only on the last bar", () => {
    const { bars, c } = mk(linear(200, 100, 100.5).concat(linear(60, 100.5, 160)), ["bb"]);
    const last = buildReadouts(bars, c, bars.length - 1)[0];
    expect(last?.value).toMatch(/%.*· (compresión|normal|expansión)/);
    expect(buildReadouts(bars, c, bars.length - 5)[0]?.value).not.toContain("·");
  });

  it("flags RVOL above 1.5x and the climax above 2.5x, in Spanish", () => {
    const bars = fromCloses(Array(40).fill(10));
    bars[39] = { ...bars[39]!, v: 3000 };
    const c = computeIndicators({ bars, tf: "1d", kind: "stock", active: new Set<IndicatorId>(["rvol"]), cvd: "continuous", ats: 2, bench: null, coinbase: null });
    expect(buildReadouts(bars, c, 39)[0]).toMatchObject({ tone: "down" });
    expect(buildReadouts(bars, c, 39)[0]?.value).toContain("clímax");
  });

  it("labels the stock CVD as an estimate and the Binance one as real", () => {
    const stock = mk(walk(60, 3), ["cvd"]);
    expect(buildReadouts(stock.bars, stock.c, 59)[0]?.label).toBe("CVD (Est.)");
    const bars = fromCloses(walk(60, 3)).map((b) => ({ ...b, tb: b.v / 2 }));
    const c = computeIndicators({ bars, tf: "4h", kind: "crypto", active: new Set<IndicatorId>(["cvd"]), cvd: "continuous", ats: 2, bench: null, coinbase: null });
    expect(buildReadouts(bars, c, 59)[0]?.label).toBe("CVD");
  });

  it("flags the log-regression reading as descriptive (it fits the loaded sample)", () => {
    const { bars, c } = mk(walk(200, 9), ["lrb"]);
    const r = buildReadouts(bars, c, 199).find((x) => x.id === "lrb");
    expect(r?.label).toContain("(descriptiva)");
    expect(r?.value).toMatch(/^R² \d,\d\d$/);
  });

  it("uses Spanish number format and tolerates a zero close in the stop distance", () => {
    const { bars, c } = mk(linear(80, 100, 150), ["ats", "atr"]);
    const r = buildReadouts(bars, c, 79);
    expect(r.find((x) => x.id === "ats")?.value).toMatch(/\d,\d\d \([+-]?\d+,\d %\)/);
    expect(r.find((x) => x.id === "atr")?.value).toMatch(/\d,\d\d · \d,\d\d %/);
  });
});
