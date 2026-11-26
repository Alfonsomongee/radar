import { describe, expect, it } from "vitest";
import { firstIndex, fromCloses, linear, nonNull, walk } from "./bars.test-util";
import { atrTrailingStop, bandwidthReading, bollinger, gaussianChannel, gaussianFilter, logRegressionBands, maRibbon } from "./overlays";

describe("MA Ribbon Pro", () => {
  const b = fromCloses(linear(260, 100, 200));

  it("has the five lines with their warm-up and slope colour", () => {
    const { lines } = maRibbon(b);
    expect(lines.map((l) => l.id)).toEqual(["sma20", "ema21", "sma30", "sma50", "sma200"]);
    expect(firstIndex(lines[0]!.values)).toBe(19);
    expect(firstIndex(lines[1]!.values)).toBe(20);
    expect(firstIndex(lines[4]!.values)).toBe(199);
    expect(lines[4]!.slope.at(-1)).toBe("up");
  });

  it("Bull Market Support Band is the area between SMA20 and EMA21 (lower <= upper)", () => {
    const { bmsb } = maRibbon(b);
    bmsb.upper.forEach((u, i) => {
      if (u !== null) expect(bmsb.lower[i]!).toBeLessThanOrEqual(u);
    });
  });

  it("with fewer than 200 bars the SMA200 is simply absent (no error)", () => {
    const { lines } = maRibbon(fromCloses(linear(120, 10, 20)));
    expect(nonNull(lines[4]!.values)).toHaveLength(0);
    expect(nonNull(lines[0]!.values).length).toBeGreaterThan(0);
  });
});

describe("Bollinger Bands (20, 2) and Bandwidth %", () => {
  it("matches a hand calculation: [1..5], n=5", () => {
    const x = bollinger([1, 2, 3, 4, 5], 5, 2);
    expect(x.mid[4]).toBe(3);
    expect(x.upper[4]).toBeCloseTo(3 + 2 * Math.SQRT2, 10);
    expect(x.lower[4]).toBeCloseTo(3 - 2 * Math.SQRT2, 10);
    expect(x.bandwidthPct[4]).toBeCloseTo(((4 * Math.SQRT2) / 3) * 100, 8);
  });

  it("a flat series has zero bandwidth, and a zero mid never divides by zero", () => {
    expect(bollinger(Array(30).fill(50)).bandwidthPct.at(-1)).toBe(0);
    expect(bollinger(Array(30).fill(0)).bandwidthPct.at(-1)).toBeNull();
  });

  it("NaN inside the window blanks the band", () => {
    const c = Array(30).fill(10);
    c[25] = Number.NaN;
    const x = bollinger(c, 20, 2);
    expect(x.mid[25]).toBeNull();
    expect(x.mid[29]).toBeNull(); // window 10..29 still contains the NaN
  });

  it("reads expansion / compression from the percentile of the last Bandwidth", () => {
    expect(bandwidthReading(linear(100, 1, 10))?.state).toBe("expansión");
    expect(bandwidthReading(linear(100, 10, 1))?.state).toBe("compresión");
    expect(bandwidthReading([null, null])).toBeNull();
  });
});

describe("Gaussian Channel", () => {
  it("a 4-pole filter has unit DC gain for every pole count", () => {
    for (const poles of [1, 2, 3, 4]) {
      const f = gaussianFilter(Array(400).fill(50), 144, poles);
      expect(f.at(-1)).toBeCloseTo(50, 8);
    }
  });

  it("is null for the first `period` bars and null everywhere on short series", () => {
    const g = gaussianChannel(fromCloses(walk(300, 5)));
    expect(firstIndex(g.mid)).toBe(144);
    const short = gaussianChannel(fromCloses(walk(60, 5)));
    expect(nonNull(short.mid)).toHaveLength(0);
  });

  it("colours by slope: green in an uptrend, red in a downtrend, and the channel straddles the line", () => {
    const up = gaussianChannel(fromCloses(linear(400, 100, 300), { spread: 2 }));
    expect(up.dir.at(-1)).toBe("up");
    const down = gaussianChannel(fromCloses(linear(400, 300, 100), { spread: 2 }));
    expect(down.dir.at(-1)).toBe("down");
    expect(up.upper.at(-1)!).toBeGreaterThan(up.mid.at(-1)!);
    expect(up.lower.at(-1)!).toBeLessThan(up.mid.at(-1)!);
  });

  it("flat ranges collapse the channel onto the line without NaN", () => {
    const g = gaussianChannel(fromCloses(Array(300).fill(100), { spread: 0 }));
    expect(g.upper.at(-1)).toBeCloseTo(100, 8);
    expect(g.lower.at(-1)).toBeCloseTo(100, 8);
  });

  it("ignores NaN bars (null there, state kept)", () => {
    const b = fromCloses(walk(300, 3));
    b[200] = { ...b[200]!, c: Number.NaN, h: Number.NaN };
    const g = gaussianChannel(b);
    expect(g.mid[200]).toBeNull();
    expect(g.mid[201]).not.toBeNull();
  });
});

describe("ATR Trailing Stop", () => {
  it("ratchets up under a rising price, below the close, never decreasing", () => {
    const t = atrTrailingStop(fromCloses(linear(80, 100, 180), { spread: 1 }), { mult: 2 });
    const vals = nonNull(t.stop);
    expect(vals.length).toBe(80 - 14);
    vals.forEach((v, i) => i > 0 && expect(v).toBeGreaterThanOrEqual(vals[i - 1]!));
    expect(t.dir.at(-1)).toBe("up");
    expect(t.stop.at(-1)!).toBeLessThan(180);
  });

  it("flips to a stop above price after a decline and respects the multiplier", () => {
    const c = [...linear(60, 100, 160), ...linear(60, 160, 90)];
    const [t15, t3] = [atrTrailingStop(fromCloses(c), { mult: 1.5 }), atrTrailingStop(fromCloses(c), { mult: 3 })];
    expect(t15.dir.at(-1)).toBe("down");
    expect(t15.stop.at(-1)!).toBeGreaterThan(90);
    const mid = 59; // top of the rally: the 3x stop sits further from price than the 1.5x one
    expect(160 - t3.stop[mid]!).toBeGreaterThan(160 - t15.stop[mid]!);
  });

  it("short and flat series do not throw", () => {
    expect(nonNull(atrTrailingStop(fromCloses([1, 2, 3])).stop)).toHaveLength(0);
    const flat = atrTrailingStop(fromCloses(Array(40).fill(10), { spread: 0 }));
    expect(flat.stop.at(-1)).toBe(10);
  });
});

describe("Logarithmic regression bands", () => {
  it("fits exponential growth exactly: bands collapse, slope = ln(1.01), R2 = 1", () => {
    const c = Array.from({ length: 200 }, (_, i) => 100 * 1.01 ** i);
    const r = logRegressionBands(c);
    expect(r.slopePerBar).toBeCloseTo(Math.log(1.01), 10);
    expect(r.r2).toBeCloseTo(1, 10);
    expect(r.mid[100]).toBeCloseTo(c[100]!, 6);
    expect(r.bands[1]!.upper[100]).toBeCloseTo(c[100]!, 4);
  });

  it("noisy data: upper2 > upper1 > mid > lower1 > lower2 and all positive", () => {
    const r = logRegressionBands(walk(300, 9));
    const i = 150;
    expect(r.bands[1]!.upper[i]!).toBeGreaterThan(r.bands[0]!.upper[i]!);
    expect(r.bands[0]!.upper[i]!).toBeGreaterThan(r.mid[i]!);
    expect(r.mid[i]!).toBeGreaterThan(r.bands[0]!.lower[i]!);
    expect(r.bands[0]!.lower[i]!).toBeGreaterThan(r.bands[1]!.lower[i]!);
    expect(r.bands[1]!.lower[i]!).toBeGreaterThan(0);
  });

  it("returns nulls with fewer than 30 valid closes and skips non-positive or NaN closes", () => {
    expect(nonNull(logRegressionBands(linear(20, 1, 5)).mid)).toHaveLength(0);
    const c = linear(100, 10, 50);
    c[10] = 0;
    c[11] = Number.NaN;
    const r = logRegressionBands(c);
    expect(r.mid[10]).toBeNull();
    expect(r.mid[11]).toBeNull();
    expect(r.mid[12]).not.toBeNull();
    expect(nonNull(logRegressionBands([]).mid)).toHaveLength(0);
  });
});
