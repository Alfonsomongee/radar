import { describe, expect, it } from "vitest";
import { type IndicatorId } from "./chart-state";
import { computeIndicators } from "./compute";
import { crosshairLabel, tickLabel } from "./format-time";
import { fromCloses, walk } from "./indicators/bars.test-util";
import { ts } from "./fixture.test-util";

const bars = fromCloses(walk(300, 21, 100));
const base = { bars, tf: "1d" as const, kind: "stock" as const, cvd: "session" as const, ats: 2 as const, bench: null, coinbase: null };
const run = (ids: IndicatorId[], extra: Partial<Parameters<typeof computeIndicators>[0]> = {}) => computeIndicators({ ...base, ...extra, active: new Set(ids) });

describe("computeIndicators", () => {
  it("computes only what is switched on", () => {
    expect(Object.keys(run([]))).toEqual([]);
    expect(Object.keys(run(["sma50"]))).toEqual(["ribbon"]);
    expect(Object.keys(run(["bb", "gc", "ats", "lrb", "cvd", "rvol", "sqz", "wt", "rsi", "atr"])).sort()).toEqual(["atr", "ats", "bb", "cvd", "gc", "lrb", "rsi", "rvol", "sqz", "wt"]);
  });

  it("each moving-average toggle draws only its own line; the support band only with its own toggle", () => {
    expect(run(["sma20", "sma200"]).ribbon?.lines.map((l) => l.id)).toEqual(["sma20", "sma200"]);
    expect(run(["sma50"]).ribbon?.bmsb).toBeNull();
    expect(run(["bmsb"]).ribbon?.lines).toEqual([]);
    expect(run(["bmsb"]).ribbon?.bmsb?.upper).toHaveLength(300);
  });

  it("has no limit on simultaneous indicators and every output is aligned to the bars", () => {
    const all = run(["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb", "bb", "gc", "ats", "lrb", "cvd", "rvol", "sqz", "wt", "rsi", "atr"]);
    expect(all.bb?.mid).toHaveLength(300);
    expect(all.wt?.mf).toHaveLength(300);
    expect(all.rsi?.rsi).toHaveLength(300);
    expect(all.cvd?.estimated).toBe(true);
  });

  it("Mansfield needs the benchmark and the premium needs Coinbase candles on a crypto chart", () => {
    expect(run(["rs"]).rs).toBeUndefined();
    expect(run(["rs"], { bench: fromCloses(walk(300, 5, 400)) }).rs).toHaveLength(300);
    expect(run(["prem"], { kind: "crypto", coinbase: null }).prem).toBeUndefined();
    expect(run(["prem"], { kind: "crypto", coinbase: bars }).prem?.at(-1)).toBe(0);
    expect(run(["prem"], { kind: "stock", coinbase: bars }).prem).toBeUndefined();
  });

  it("empty input yields nothing and does not throw", () => {
    expect(computeIndicators({ ...base, bars: [], active: new Set<IndicatorId>(["bb", "gc", "wt", "rsi"]) })).toEqual({});
  });

  it("very short series (1M/3M style) stay safe: SMA200 simply absent", () => {
    const short = fromCloses(walk(30, 2));
    const r = computeIndicators({ ...base, bars: short, tf: "1M", active: new Set<IndicatorId>(["sma200", "bb", "wt", "gc"]) });
    expect(r.ribbon?.lines.find((l) => l.id === "sma200")?.values.every((v) => v === null)).toBe(true);
    expect(r.bb?.mid.some((v) => v !== null)).toBe(true);
    expect(r.wt?.wt1.every((v) => v === null)).toBe(true);
  });

  it("CVD uses the New York day for intraday stock bars and UTC for crypto", () => {
    const intraday = [ts("2026-11-25T03:00:00Z"), ts("2026-11-25T06:00:00Z")].map((t) => ({ t, o: 1, h: 2, l: 1, c: 2, v: 10 }));
    expect(computeIndicators({ ...base, bars: intraday, tf: "5m", active: new Set<IndicatorId>(["cvd"]) }).cvd?.values).toEqual([10, 10]);
    expect(computeIndicators({ ...base, bars: intraday, tf: "4h", kind: "crypto", active: new Set<IndicatorId>(["cvd"]) }).cvd?.values).toEqual([10, 20]);
  });
});

describe("axis labels", () => {
  it("shows stock intraday in New York time and crypto in UTC (no timestamp shifting)", () => {
    const t = ts("2026-11-24T14:30:00Z"); // 09:30 ET
    expect(tickLabel(t, 3, "stock", true)).toBe("09:30");
    expect(tickLabel(t, 3, "crypto", true)).toBe("14:30");
    expect(crosshairLabel(t, "stock", true)).toContain("09:30");
    expect(crosshairLabel(t, "crypto", true)).toContain("14:30");
  });

  it("daily and longer bars show their UTC calendar date in every zone", () => {
    expect(crosshairLabel(ts("2026-11-24T00:00:00Z"), "stock", false)).toContain("2026");
    expect(tickLabel(ts("2026-11-24T00:00:00Z"), 2, "stock", false)).toBe("24");
    expect(tickLabel(ts("2026-11-01T00:00:00Z"), 1, "stock", false)).toMatch(/nov/i);
    expect(tickLabel(ts("2026-01-01T00:00:00Z"), 0, "stock", false)).toBe("2026");
  });

  it("summer time moves the New York label, not the UTC one", () => {
    expect(tickLabel(ts("2026-07-15T13:30:00Z"), 3, "stock", true)).toBe("09:30");
    expect(tickLabel(ts("2026-07-15T13:30:00Z"), 3, "crypto", true)).toBe("13:30");
  });
});
