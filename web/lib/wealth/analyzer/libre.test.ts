import { describe, expect, it } from "vitest";
import type { Ohlcv } from "../../indicators";
import { closedWeekly, countPerOriginalWindow, equivalentWindow, libreScore, libreVerdict, priceValues, rulePoints, type Values } from "./libre";
import { type Component, PARAMS } from "./params";

const COMP = PARAMS.libre.components as Record<string, Component>;
const rule = (c: string, r: string) => (COMP[c] as Component).rules[r] as never;

/** Every rule at its maximum (linear: at `hi`; flags: true); volume=false leaves the volume rules without data. */
function allMax(volume = true): Values {
  const out: Values = {};
  for (const [cn, comp] of Object.entries(COMP)) {
    out[cn] = {};
    for (const [rn, r] of Object.entries(comp.rules)) (out[cn] as Record<string, number | boolean>)[rn] = r.kind === "linear" ? r.hi : true;
  }
  if (!volume) Object.assign(out.agotamiento as object, { volume_climax: null, distribution_days: null, obv_divergence: null });
  return out;
}

describe("rule points (mirror of test_libre_score.py)", () => {
  it("linear and flag rules", () => {
    const rsi = rule("extension", "rsi_weekly");
    expect(rulePoints(rsi, 65)).toBe(0);
    expect(rulePoints(rsi, 80)).toBe(7);
    expect(rulePoints(rsi, 72.5)).toBeCloseTo(3.5);
    expect(rulePoints(rsi, 99)).toBe(7);
    expect(rulePoints(rsi, 10)).toBe(0);
    expect(rulePoints(rsi, null)).toBeNull();
    const fund = rule("fundamentales", "fund_rank"); // descending 50 -> 25
    expect(rulePoints(fund, 50)).toBe(0);
    expect(rulePoints(fund, 25)).toBe(4);
    expect(rulePoints(fund, 37.5)).toBeCloseTo(2);
    const flag = rule("ruptura", "chandelier_break");
    expect([rulePoints(flag, true), rulePoints(flag, false)]).toEqual([10, 0]);
  });
});

describe("score and verdict", () => {
  it("extension alone is 25 of 25 and only maintains (ANALYZER §8)", () => {
    const s = libreScore({ extension: { rsi_weekly: 80, d50_atr: 4.5, dist_sma200_pct: 0.5, consecutive_up_weeks: 10 } }, true);
    expect(s.byComponent.extension).toBe(25);
    expect([s.denominator, s.score]).toEqual([100, 25]);
    expect(libreVerdict(s.score, s.byComponent.ruptura as number)).toBe("MANTENER");
  });

  it("the denominator is 100 for the S&P 500 and 85 for the rest", () => {
    expect(libreScore(allMax(), true).denominator).toBe(100);
    expect(libreScore(allMax(), true).score).toBeCloseTo(100);
    const o = libreScore(allMax(), false);
    expect(o.denominator).toBe(85);
    expect(o.byComponent.fundamentales).toBeUndefined();
    expect(o.score).toBeCloseTo(100);
  });

  it.each([[true, 100], [false, 85]])("missing data adds 0 points and never shrinks the denominator (sp500=%s)", (sp500, den) => {
    const a = libreScore(allMax(true), sp500);
    const b = libreScore(allMax(false), sp500);
    expect([a.denominator, b.denominator]).toEqual([den, den]);
    expect(b.points).toBeCloseTo(a.points - (6 + 6 + 5));
    expect(b.score).toBeLessThan(a.score);
    expect(new Set(b.noData)).toEqual(new Set(["agotamiento.volume_climax", "agotamiento.distribution_days", "agotamiento.obv_divergence"]));
    expect(a.noData).toEqual([]);
  });

  it("absent rule keys are 'sin dato', not a smaller denominator", () => {
    const s = libreScore({}, false);
    expect([s.points, s.denominator, s.score]).toEqual([0, 85, 0]);
    const n = Object.entries(COMP).filter(([k]) => k !== "fundamentales").reduce((t, [, c]) => t + Object.keys(c.rules).length, 0);
    expect(s.noData).toHaveLength(n);
  });

  it("sentiment only adds: a calm market never subtracts", () => {
    expect(libreScore({ sentimiento: { vix: 12, vix_vix3m: 0.8, breadth200: 0.9 } }, true).byComponent.sentimiento).toBe(0);
  });

  it("verdict boundaries and the break requirement for VENDER", () => {
    expect(libreVerdict(34.9, 0)).toBe("MANTENER");
    expect(libreVerdict(35, 0)).toBe("VIGILAR");
    expect(libreVerdict(54.9, 0)).toBe("VIGILAR");
    expect(libreVerdict(55, 0)).toBe("REDUCIR");
    expect(libreVerdict(80, 0)).toBe("REDUCIR"); // exhaustion without a break
    expect(libreVerdict(75, 10)).toBe("VENDER");
    expect(libreVerdict(75, 9.9)).toBe("REDUCIR");
  });
});

describe("crypto calendar contract", () => {
  it.each([[200, 290], [50, 72], [22, 32], [25, 36], [14, 20]])("%i sessions -> %i natural days", (s, d) => {
    expect(equivalentWindow(s, true)).toBe(d);
    expect(equivalentWindow(s, false)).toBe(s);
  });
  it("rescales the distribution count to the 25-bar scale", () => {
    expect(countPerOriginalWindow(7.2, 25, 36)).toBeCloseTo(5);
    expect(countPerOriginalWindow(5, 25, 25)).toBe(5);
  });
});

// --- indicator values from hand-made bars ---------------------------------------------------------

type W = { c: number; h?: number; l?: number; v?: number };
/** One week = five identical Mon-Fri daily bars (so weekly bars and OBV are easy to reason about). */
function weeks(ws: W[], start = "2024-01-01"): Ohlcv[] {
  const out: Ohlcv[] = [];
  const t0 = Date.parse(`${start}T00:00:00Z`);
  ws.forEach((w, i) => {
    for (let d = 0; d < 5; d++) {
      const date = new Date(t0 + (i * 7 + d) * 86_400_000).toISOString().slice(0, 10);
      out.push({ date, open: w.c, high: w.h ?? w.c, low: w.l ?? w.c, close: w.c, volume: w.v ?? 100 });
    }
  });
  return out;
}
const friday = (bars: Ohlcv[]) => (bars[bars.length - 1] as Ohlcv).date;
const get = (v: Values, c: string, r: string) => (v[c] as Record<string, unknown>)[r];

describe("closed weekly bars", () => {
  const bars = weeks([{ c: 1 }, { c: 2 }]);
  it("drops the week in progress and keeps it from Friday (stocks)", () => {
    expect(closedWeekly(bars.slice(0, -2), "2024-01-10", false)).toHaveLength(1); // Wednesday of week 2
    expect(closedWeekly(bars, friday(bars), false)).toHaveLength(2);
  });
  it("crypto weeks close on Sunday UTC", () => {
    expect(closedWeekly(bars, friday(bars), true)).toHaveLength(1); // Friday: not closed for 24/7 assets
    expect(closedWeekly(bars, "2024-01-14", true)).toHaveLength(2); // Sunday
  });
});

describe("price values", () => {
  it("counts consecutive weekly up-closes; closes-only data leaves OHLC and volume rules without data", () => {
    const b = weeks(Array.from({ length: 12 }, (_, i) => ({ c: 100 + i })));
    const v = priceValues(b, friday(b), { crypto: false, coverage: "close" });
    expect(get(v, "extension", "consecutive_up_weeks")).toBe(11);
    for (const k of ["volume_climax", "distribution_days", "obv_divergence"]) expect(get(v, "agotamiento", k)).toBeNull();
    expect(get(v, "ruptura", "chandelier_break")).toBeNull();
    expect(get(v, "extension", "d50_atr")).toBeNull();
    expect(get(v, "ruptura", "weekly_close_below_sma200")).toBeNull(); // not enough history
  });

  it("weekly_close_below_sma50/200 compare the last closed weekly close with the DAILY SMA50/SMA200 (STRATEGY X7), not 50/200-week averages", () => {
    // 52 weeks (260 sessions): enough for a daily SMA200 but nowhere near 200 weekly bars
    const calm: W[] = Array.from({ length: 51 }, () => ({ c: 100 }));
    const below = weeks([...calm, { c: 90 }]);
    const above = weeks([...calm, { c: 110 }]);
    const f = (b: Ohlcv[], r: string) => get(priceValues(b, friday(b), { crypto: false, coverage: "close" }), "ruptura", r);
    expect([f(below, "weekly_close_below_sma50"), f(below, "weekly_close_below_sma200")]).toEqual([true, true]);
    expect([f(above, "weekly_close_below_sma50"), f(above, "weekly_close_below_sma200")]).toEqual([false, false]);
    // the SMA is taken on the date of the weekly close: a half-finished week does not move the comparison
    const midweek = below.slice(0, -2); // Wednesday of the last week
    expect(get(priceValues(midweek, (midweek[midweek.length - 1] as Ohlcv).date, { crypto: false, coverage: "close" }), "ruptura", "weekly_close_below_sma50")).toBe(false); // last CLOSED week closed at 100
  });

  it("crypto uses the scaled daily windows (SMA50 -> 72 days, SMA200 -> 290 days) for the weekly-close test", () => {
    const days = (n: number, f: (i: number) => number): Ohlcv[] => {
      const end = Date.parse("2026-11-08T00:00:00Z"); // Sunday: the last week is closed
      return Array.from({ length: n }, (_, i) => {
        const c = f(i);
        return { date: new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10), open: c, high: c, low: c, close: c, volume: 0 };
      });
    };
    const flatThenDrop = days(300, (i) => (i < 297 ? 100 : 80));
    const v = priceValues(flatThenDrop, "2026-11-08", { crypto: true, coverage: "close" });
    expect([get(v, "ruptura", "weekly_close_below_sma50"), get(v, "ruptura", "weekly_close_below_sma200")]).toEqual([true, true]);
    const short = days(250, () => 100); // 250 < 290 days: the crypto SMA200 has no data
    expect(get(priceValues(short, "2026-11-08", { crypto: true, coverage: "close" }), "ruptura", "weekly_close_below_sma200")).toBeNull();
  });

  it("rsi_divergence_weekly: a new 26-week high with a lower weekly RSI than at the previous high", () => {
    const c: number[] = [];
    for (let i = 0; i < 20; i++) c.push(100); // flat
    for (let i = 1; i <= 6; i++) c.push(100 + 5 * i); // ramp to 130 (RSI 100: no losses yet)
    for (let i = 1; i <= 5; i++) c.push(130 - 4 * i); // pullback to 110
    for (let i = 1; i <= 9; i++) c.push(110 + 3.5 * i); // recovers above the old high: 141.5
    const b = weeks(c.map((x) => ({ c: x })));
    expect(get(priceValues(b, friday(b), { crypto: false, coverage: "close" }), "agotamiento", "rsi_divergence_weekly")).toBe(true);
    // a straight climb has RSI 100 at every high: no divergence
    const up = weeks(Array.from({ length: 40 }, (_, i) => ({ c: 100 + i })));
    expect(get(priceValues(up, friday(up), { crypto: false, coverage: "close" }), "agotamiento", "rsi_divergence_weekly")).toBe(false);
  });

  it("chandelier_break: a close below the highest high minus 3 ATR", () => {
    const flat: W[] = Array.from({ length: 14 }, () => ({ c: 100, h: 101, l: 99 }));
    const broke = weeks([...flat, { c: 80, h: 81, l: 79 }]);
    const fine = weeks([...flat, { c: 100, h: 101, l: 99 }]);
    expect(get(priceValues(broke, friday(broke), { crypto: false, coverage: "ohlcv" }), "ruptura", "chandelier_break")).toBe(true);
    expect(get(priceValues(fine, friday(fine), { crypto: false, coverage: "ohlcv" }), "ruptura", "chandelier_break")).toBe(false);
  });

  it("volume_climax: 2x volume, close in the lower 40 % of the week and a 26-week high", () => {
    const base: W[] = Array.from({ length: 25 }, () => ({ c: 100, h: 101, l: 99, v: 20 }));
    const climax = weeks([...base, { c: 105, h: 120, l: 100, v: 60 }]); // close at 25 % of the range, 3x volume
    const strong = weeks([...base, { c: 118, h: 120, l: 100, v: 60 }]); // close near the high
    const quiet = weeks([...base, { c: 105, h: 120, l: 100, v: 20 }]); // no volume surge
    const f = (b: Ohlcv[]) => get(priceValues(b, friday(b), { crypto: false, coverage: "ohlcv" }), "agotamiento", "volume_climax");
    expect([f(climax), f(strong), f(quiet)]).toEqual([true, false, false]);
  });

  it("distribution_days counts down days on rising volume, rescaled to the 25-bar scale for crypto", () => {
    const mk = (n: number): Ohlcv[] =>
      Array.from({ length: n }, (_, i) => {
        const close = 100 * 0.99 ** i;
        return { date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), open: close, high: close, low: close, close, volume: 1000 + i };
      });
    const s = mk(60);
    expect(get(priceValues(s, (s[59] as Ohlcv).date, { crypto: false, coverage: "ohlcv" }), "agotamiento", "distribution_days")).toBe(25);
    expect(get(priceValues(s, (s[59] as Ohlcv).date, { crypto: true, coverage: "ohlcv" }), "agotamiento", "distribution_days")).toBeCloseTo(25); // 36 of 36 -> 25
    const flat = weeks(Array.from({ length: 10 }, () => ({ c: 100 })));
    expect(get(priceValues(flat, friday(flat), { crypto: false, coverage: "ohlcv" }), "agotamiento", "distribution_days")).toBe(0);
  });

  it("obv_divergence: a 13-week price high that OBV does not confirm", () => {
    // OBV moves only on each Monday (the other days repeat the close): +100 x5, -300 x3, +10 x4
    const closes = [100, 102, 104, 106, 108, 110, 109, 108, 107, 111, 112, 113, 114];
    const vol = [100, 100, 100, 100, 100, 100, 300, 300, 300, 10, 10, 10, 10];
    const b = weeks(closes.map((c, i) => ({ c, v: vol[i] })));
    expect(get(priceValues(b, friday(b), { crypto: false, coverage: "ohlcv" }), "agotamiento", "obv_divergence")).toBe(true);
    const confirmed = weeks(closes.map((c) => ({ c, v: 100 })));
    expect(get(priceValues(confirmed, friday(confirmed), { crypto: false, coverage: "ohlcv" }), "agotamiento", "obv_divergence")).toBe(false);
  });
});
