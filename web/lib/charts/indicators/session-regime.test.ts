import { describe, expect, it } from "vitest";
import type { Bar } from "../types";
import { expectedRthBars, intradaySessionRegime, isSessionRegimeTf } from "./session-regime";

// Synthetic 5-minute sessions. 2024-03-04 ... crosses the US daylight-saving change (Sunday 10 March): the open is 14:30 UTC before it and 13:30 UTC after.

const offsetHours = (date: string) => (date < "2024-03-10" ? 5 : 4);
const openUtc = (date: string) => Date.parse(`${date}T09:30:00-0${offsetHours(date)}:00`) / 1000;
const weekdays = (from: string, n: number): string[] => {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
};
const sample = (w: number[]) => {
  const m = w.reduce((a, b) => a + b, 0) / w.length;
  return w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1);
};

/** One session: `bars` regular bars of `min` minutes whose close is `close(k)`. `pre` adds pre-market bars that must be ignored. */
function session(date: string, close: (k: number) => number, { bars = 78, min = 5, pre = 0 }: { bars?: number; min?: number; pre?: number } = {}): Bar[] {
  const t0 = openUtc(date);
  const out: Bar[] = [];
  for (let k = -pre; k < bars; k++) {
    const c = k < 0 ? 999 : close(k);
    out.push({ t: t0 + k * min * 60, o: c, h: c, l: c, c, v: 100 });
  }
  return out;
}

/** 22 complete sessions of constant price whose daily returns alternate +s / -s, then the test day. */
function history(swing = 0.01, n = 22): { bars: Bar[]; dates: string[]; lastClose: number; closes: number[] } {
  const dates = weekdays("2024-03-04", n + 3);
  const bars: Bar[] = [];
  const closes: number[] = [];
  let p = 100;
  for (let j = 0; j < n; j++) {
    p *= Math.exp(j === 0 ? 0 : j % 2 === 1 ? swing : -swing);
    closes.push(p);
    bars.push(...session(dates[j] as string, () => p, { pre: 3 }));
  }
  return { bars, dates, lastClose: p, closes };
}

const testDay = (P: number, date: string, bars = 78): Bar[] =>
  session(date, (k) => P * Math.exp(k < 5 ? 0.001 : k === 5 ? 0.004 : k < 65 ? 0.01 : k === 65 ? 0.02 : k < 71 ? 0 : k === 71 ? 0.03 : -0.01), { bars, pre: 3 });

describe("intraday session regime (5m / 15m, regular hours only)", () => {
  it("only applies to 5m / 15m and expects 78 / 26 regular bars", () => {
    expect(isSessionRegimeTf("5m") && isSessionRegimeTf("15m")).toBe(true);
    expect(isSessionRegimeTf("1h")).toBe(false);
    expect(expectedRthBars(5)).toBe(78);
    expect(expectedRthBars(15)).toBe(26);
    expect(intradaySessionRegime([], { tf: "1h", symbol: "SPY" })).toBeNull();
    expect(intradaySessionRegime([], { tf: "5m", symbol: "SPY" })?.sessions).toEqual([]);
  });

  it("splits by New York date across the DST change, ignores pre-market bars and sees every session as complete", () => {
    const h = history();
    const r = intradaySessionRegime(h.bars, { tf: "5m", symbol: "NVDA" }) as NonNullable<ReturnType<typeof intradaySessionRegime>>;
    expect(r.sessions).toHaveLength(22);
    expect(r.sessions.every((s) => s.complete && s.barsInSession === 78 && !s.omitted)).toBe(true);
    expect(r.sessions.map((s) => s.date)).toEqual(h.dates.slice(0, 22));
    expect(r.sessions[5]?.date).toBe("2024-03-11"); // first session after the clocks changed
  });

  it("INDEX_ETF: ONFH and ROD (to 15:30) over the 20-session volatility, continuation lean", () => {
    const h = history();
    const bars = [...h.bars, ...testDay(h.lastClose, h.dates[22] as string)];
    const r = intradaySessionRegime(bars, { tf: "5m", symbol: "SPY" }) as NonNullable<ReturnType<typeof intradaySessionRegime>>;
    expect(r.assetType).toBe("INDEX_ETF");
    const s = r.latest!;
    const rets = h.closes.slice(-21).slice(1).map((c, i) => Math.log(c / (h.closes.slice(-21)[i] as number)));
    const sigma = Math.sqrt(sample(rets));
    expect(s.sigmaPrior).toBeCloseTo(sigma, 12);
    expect(s.prevClose).toBeCloseTo(h.lastClose, 9);
    expect(s.onfh).toBeCloseTo(0.004, 12); // overnight + first half hour: price at 10:00 vs previous close
    expect(s.rod).toBeCloseTo(0.03, 12); // price at 15:30
    expect(s.rod3).toBeCloseTo(0.02, 12); // price at 15:00
    expect(s.onfhZ).toBeCloseTo(0.004 / sigma, 10);
    expect(s.rodZ).toBeCloseTo(0.03 / sigma, 10);
    expect(s.lean).toBe("alcista");
    expect(s.complete).toBe(true);
  });

  it("SINGLE_STOCK: the signal is -ROD3 / sigmaPrior (sign inverted) and there is no ETF lean", () => {
    const h = history();
    const bars = [...h.bars, ...testDay(h.lastClose, h.dates[22] as string)];
    const r = intradaySessionRegime(bars, { tf: "5m", symbol: "NVDA" })!;
    expect(r.assetType).toBe("SINGLE_STOCK");
    const s = r.latest!;
    expect(s.rod3Inv).toBeCloseTo(-0.02 / (s.sigmaPrior as number), 10);
    expect(s.rod3Inv as number).toBeLessThan(0);
    expect(s.cautionHighVol).toBe(false); // 1 % daily moves: about 16 % a year
    const wild = history(0.04);
    const w = intradaySessionRegime([...wild.bars, ...testDay(wild.lastClose, wild.dates[22] as string)], { tf: "5m", symbol: "NVDA" })!;
    expect(w.latest?.cautionHighVol).toBe(true); // 4 % daily moves: about 63 % a year
  });

  it("per-bar series: each measure appears from the bar that prints it and only inside the regular session", () => {
    const h = history();
    const bars = [...h.bars, ...testDay(h.lastClose, h.dates[22] as string)];
    const r = intradaySessionRegime(bars, { tf: "5m", symbol: "SPY" })!;
    const day = r.latest!;
    const first = day.startIndex;
    expect(r.onfhZ[first + 4]).toBeNull();
    expect(r.onfhZ[first + 5]).toBe(day.onfhZ);
    expect(r.rodZ[first + 70]).toBeNull();
    expect(r.rodZ[first + 71]).toBe(day.rodZ);
    expect(r.rod3Inv[first + 64]).toBeNull();
    expect(r.rod3Inv[first + 65]).toBe(day.rod3Inv);
    expect(r.onfhZ[first - 1]).toBeNull(); // the pre-market bar of that day
    expect(r.onfhZ[day.endIndex]).toBe(day.onfhZ);
  });

  it("an earlier half-day is omitted but its close still serves as the next previous close", () => {
    const h = history(0.01, 22);
    const half = session(h.dates[22] as string, () => 105, { bars: 42, pre: 3 }); // closes at 13:00
    const next = session(h.dates[23] as string, () => 106);
    const r = intradaySessionRegime([...h.bars, ...half, ...next], { tf: "5m", symbol: "SPY" })!;
    const [halfDay, nextDay] = r.sessions.slice(-2);
    expect(halfDay).toMatchObject({ omitted: true, complete: false, inProgress: false, barsInSession: 42, onfh: null, rod: null, onfhZ: null });
    expect(nextDay?.prevClose).toBe(105);
    expect(nextDay?.sigmaPrior).not.toBeNull();
    expect(r.onfhZ[halfDay!.startIndex + 10]).toBeNull();
  });

  it("a day with a hole in the data before the early-close hour leaves the next previous close unknown", () => {
    const h = history(0.01, 22);
    const hole = session(h.dates[22] as string, () => 105, { bars: 20 }); // stops at 11:10, not a real early close
    const next = session(h.dates[23] as string, () => 106);
    const r = intradaySessionRegime([...h.bars, ...hole, ...next], { tf: "5m", symbol: "SPY" })!;
    expect(r.sessions.at(-2)?.omitted).toBe(true);
    expect(r.latest?.prevClose).toBeNull();
    expect(r.latest?.onfh).toBeNull();
  });

  it("the latest session counts while it is in progress, with only what has printed", () => {
    const h = history();
    const partial = testDay(h.lastClose, h.dates[22] as string).filter((b) => b.t < openUtc(h.dates[22] as string) + 20 * 300);
    const r = intradaySessionRegime([...h.bars, ...partial], { tf: "5m", symbol: "SPY" })!;
    const s = r.latest!;
    expect(s).toMatchObject({ inProgress: true, omitted: false, complete: false, barsInSession: 20 });
    expect(s.onfh).toBeCloseTo(0.004, 12);
    expect(s.rod).toBeNull();
    expect(s.rod3).toBeNull();
    const early = intradaySessionRegime([...h.bars, ...partial.filter((b) => b.t < openUtc(h.dates[22] as string) + 3 * 300)], { tf: "5m", symbol: "SPY" })!;
    expect(early.latest?.onfh).toBeNull(); // the 10:00 bar has not printed
  });

  it("with fewer than 20 prior complete sessions there is no volatility and no z-score", () => {
    const h = history(0.01, 15);
    const r = intradaySessionRegime([...h.bars, ...testDay(h.lastClose, h.dates[15] as string)], { tf: "5m", symbol: "SPY" })!;
    expect(r.latest?.sigmaPrior).toBeNull();
    expect(r.latest?.onfh).not.toBeNull();
    expect(r.latest?.onfhZ).toBeNull();
    expect(r.latest?.rod3Inv).toBeNull();
  });

  it("flat history (zero volatility) gives no z-score instead of a division by zero", () => {
    const h = history(0);
    const r = intradaySessionRegime([...h.bars, ...testDay(h.lastClose, h.dates[22] as string)], { tf: "5m", symbol: "SPY" })!;
    expect(r.latest?.sigmaPrior).toBeNull();
    expect(r.latest?.onfhZ).toBeNull();
    expect(Number.isNaN(r.latest?.rodZ as number)).toBe(false);
  });

  it("15-minute bars: 26 regular bars make a complete day", () => {
    const dates = weekdays("2024-04-01", 23);
    const bars: Bar[] = [];
    let p = 100;
    dates.slice(0, 22).forEach((d, j) => {
      p *= Math.exp(j % 2 ? 0.01 : -0.01);
      bars.push(...session(d, () => p, { bars: 26, min: 15 }));
    });
    bars.push(...session(dates[22] as string, (k) => p * (k >= 1 ? 1.01 : 1), { bars: 26, min: 15 }));
    const r = intradaySessionRegime(bars, { tf: "15m", symbol: "SPY" })!;
    expect(r.expectedBars).toBe(26);
    expect(r.sessions.every((s) => s.complete)).toBe(true);
    expect(r.latest?.onfh).toBeCloseTo(Math.log(1.01), 12); // bar 1 ends at 10:00
  });

  it("is point-in-time: cutting the bars never changes what was already printed", () => {
    const h = history();
    const full = [...h.bars, ...testDay(h.lastClose, h.dates[22] as string)];
    const a = intradaySessionRegime(full, { tf: "5m", symbol: "NVDA" })!;
    const cut = full.length - 30;
    const b = intradaySessionRegime(full.slice(0, cut), { tf: "5m", symbol: "NVDA" })!;
    expect(b.onfhZ).toEqual(a.onfhZ.slice(0, cut));
    expect(b.rod3Inv).toEqual(a.rod3Inv.slice(0, cut));
    expect(b.rodZ).toEqual(a.rodZ.slice(0, cut));
  });

  it("a non-positive close is never turned into a return", () => {
    const h = history();
    const day = testDay(h.lastClose, h.dates[22] as string).map((b, i) => (i === 3 + 5 ? { ...b, c: 0 } : b)); // the 10:00 bar
    const r = intradaySessionRegime([...h.bars, ...day], { tf: "5m", symbol: "SPY" })!;
    expect(r.latest?.onfh).toBeNull();
    expect(r.latest?.rod).not.toBeNull();
  });
});
