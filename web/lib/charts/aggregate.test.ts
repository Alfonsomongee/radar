import { describe, expect, it } from "vitest";
import { aggregateMonthly, aggregateQuarterly, aggregateSession, aggregateUtcBlocks, aggregateWeekly, filterSession } from "./aggregate";
import { fx, ts } from "./fixture.test-util";
import { parseAlpacaBars, parseCoinbaseCandles } from "./parsers";
import type { Bar } from "./types";

const day = parseAlpacaBars(fx("alpaca_aapl_5min_ext.json"), "AAPL", "intraday");
const sum = (b: Bar[]) => b.reduce((a, x) => a + x.v, 0);
const daily = (date: string, o: number, h: number, l: number, c: number, v = 100): Bar => ({ t: ts(`${date}T00:00:00Z`), o, h, l, c, v });

describe("session filter", () => {
  it("keeps 78 regular bars out of 192 extended-hours bars", () => {
    expect(filterSession(day, false)).toHaveLength(78);
    expect(filterSession(day, true)).toHaveLength(192);
  });
});

describe("session-anchored buckets from real 5-minute SIP bars", () => {
  it("builds 7 hourly buckets from 09:30 ET and conserves volume", () => {
    const reg = filterSession(day, false);
    const h = aggregateSession(day, 60, false);
    expect(h.map((b) => b.t)).toEqual([14, 15, 16, 17, 18, 19, 20].map((hr) => ts(`2026-11-24T${hr}:30:00Z`)));
    expect(sum(h)).toBe(sum(reg));
    expect(h[0]?.o).toBe(reg[0]?.o);
    expect(h.at(-1)?.c).toBe(reg.at(-1)?.c);
    expect(h[0]?.h).toBe(Math.max(...reg.slice(0, 12).map((b) => b.h)));
  });

  it("builds two 4h regular buckets (09:30-13:30, 13:30-16:00)", () => {
    const f = aggregateSession(day, 240, false);
    expect(f.map((b) => b.t)).toEqual([ts("2026-11-24T14:30:00Z"), ts("2026-11-24T18:30:00Z")]);
    expect(sum(f)).toBe(sum(filterSession(day, false)));
  });

  it("with Pre/Post adds 04:00-08:00, 08:00-09:30 and 16:00-20:00 buckets", () => {
    const f = aggregateSession(day, 240, true);
    expect(f.map((b) => b.t)).toEqual(["09:00", "13:00", "14:30", "18:30", "21:00"].map((hm) => ts(`2026-11-24T${hm}:00Z`)));
    expect(sum(f)).toBe(sum(day));
  });

  it("does not mutate its input", () => {
    const copy = JSON.stringify(day);
    aggregateSession(day, 60, true);
    expect(JSON.stringify(day)).toBe(copy);
  });

  it("handles empty input and flat bars", () => {
    expect(aggregateSession([], 60, true)).toEqual([]);
    const flat: Bar[] = [0, 5, 10].map((m) => ({ t: ts("2026-11-24T14:30:00Z") + m * 60, o: 10, h: 10, l: 10, c: 10, v: 0 }));
    expect(aggregateSession(flat, 60, false)).toEqual([{ t: ts("2026-11-24T14:30:00Z"), o: 10, h: 10, l: 10, c: 10, v: 0 }]);
  });
});

describe("weekly, monthly and quarterly", () => {
  const d: Bar[] = [
    daily("2026-01-26", 10, 12, 9, 11), // Mon
    daily("2026-01-30", 11, 15, 10, 14), // Fri
    daily("2026-02-02", 14, 16, 13, 15), // next Monday, new month
    daily("2026-03-31", 15, 20, 14, 19),
    daily("2026-04-01", 19, 21, 18, 20),
  ];

  it("weekly: ISO weeks, keyed by the last session, OHLC folded", () => {
    const w = aggregateWeekly(d);
    expect(w).toHaveLength(3); // Mar 31 (Tue) and Apr 1 (Wed) share the week of Mar 30
    expect(w[0]).toEqual({ t: ts("2026-01-30T00:00:00Z"), o: 10, h: 15, l: 9, c: 14, v: 200 });
  });

  it("monthly and quarterly (3M built from 1M)", () => {
    const m = aggregateMonthly(d);
    expect(m.map((b) => b.c)).toEqual([14, 15, 19, 20]);
    const q = aggregateQuarterly(m);
    expect(q).toHaveLength(2);
    expect(q[0]).toMatchObject({ o: 10, h: 20, l: 9, c: 19, v: 400 });
    expect(q[1]).toMatchObject({ o: 19, c: 20 });
  });

  it("matches the /ticker weekly rule on the real daily fixture", () => {
    const real = parseAlpacaBars(fx("alpaca_aapl_1day_recent.json"), "AAPL", "daily");
    const w = aggregateWeekly(real);
    expect(sum(w)).toBe(sum(real));
    expect(w.at(-1)?.t).toBe(real.at(-1)?.t);
  });
});

describe("UTC 4h blocks (Coinbase 1h -> 4h)", () => {
  it("groups 00/04/08/12/16/20 UTC and carries volume", () => {
    const h1 = parseCoinbaseCandles(fx("coinbase_btcusd_1h.json"));
    const h4 = aggregateUtcBlocks(h1, 4);
    expect(h4.every((b) => b.t % (4 * 3600) === 0)).toBe(true);
    expect(h4[0]?.t).toBe(ts("2026-11-24T00:00:00Z"));
    expect(sum(h4)).toBeCloseTo(sum(h1), 6);
    expect(h4[0]?.o).toBe(h1[0]?.o);
    expect(h4[0]?.c).toBe(h1[3]?.c);
  });
});

describe("taker-buy volume survives aggregation", () => {
  it("sums tb when present", () => {
    const b: Bar[] = [
      { t: ts("2026-01-01T00:00:00Z"), o: 1, h: 2, l: 1, c: 2, v: 10, tb: 4 },
      { t: ts("2026-01-01T01:00:00Z"), o: 2, h: 3, l: 2, c: 3, v: 10, tb: 7 },
    ];
    expect(aggregateUtcBlocks(b, 4)[0]?.tb).toBe(11);
  });
});
