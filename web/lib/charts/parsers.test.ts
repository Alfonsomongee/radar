import { describe, expect, it } from "vitest";
import { fx, ts } from "./fixture.test-util";
import { alpacaNextPageToken, parseAlpacaBars, parseBinanceKlines, parseCoinbaseCandles, parseYahooIntraday } from "./parsers";

describe("Alpaca parser (recorded SIP fixtures)", () => {
  it("parses a full extended-hours day of 5-minute bars, ascending", () => {
    const bars = parseAlpacaBars(fx("alpaca_aapl_5min_ext.json"), "AAPL", "intraday");
    expect(bars).toHaveLength(192);
    expect(bars[0]?.t).toBe(ts("2026-11-24T09:00:00Z")); // 04:00 ET: SIP returns pre-market
    expect(bars.at(-1)?.t).toBe(ts("2026-11-25T00:55:00Z")); // 19:55 ET: and post-market
    expect(bars.every((b, i) => i === 0 || b.t > (bars[i - 1] as { t: number }).t)).toBe(true);
  });

  it("stamps daily bars at UTC midnight of the exchange date and keeps SMH/QQQ separate", () => {
    const json = fx("alpaca_aapl_1day_recent.json");
    const aapl = parseAlpacaBars(json, "AAPL", "daily");
    expect(aapl.at(-1)?.t).toBe(ts("2026-11-25T00:00:00Z"));
    expect(aapl.at(-2)).toMatchObject({ t: ts("2026-11-24T00:00:00Z"), o: 348.06, h: 354.4, l: 345.88, c: 354.07, v: 41421401 });
    expect(parseAlpacaBars(json, "SMH", "daily").length).toBeGreaterThan(0);
    expect(parseAlpacaBars(json, "ZZZZ", "daily")).toEqual([]);
  });

  it("keeps the split-adjusted NVDA series continuous across 2024-06-10", () => {
    const split = parseAlpacaBars(fx("alpaca_nvda_1day_split.json"), "NVDA", "daily");
    const raw = parseAlpacaBars(fx("alpaca_nvda_1day_raw.json"), "NVDA", "daily");
    const jump = (b: typeof split) => (b.find((x) => x.t === ts("2024-06-10T00:00:00Z"))?.c ?? 0) / (b.find((x) => x.t === ts("2024-06-07T00:00:00Z"))?.c ?? 1);
    expect(jump(split)).toBeCloseTo(1, 1);
    expect(jump(raw)).toBeLessThan(0.15);
  });

  it("drops invalid candles instead of repairing them", () => {
    const json = { bars: { X: [{ t: "2026-01-02T14:30:00Z", o: 10, h: 9, l: 8, c: 9, v: 1 }, { t: "2026-01-02T14:35:00Z", o: 10, h: 11, l: 9, c: 10, v: 5 }, { t: "bad", o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: "2026-01-02T14:40:00Z", o: 0, h: 1, l: 0, c: 1, v: 1 }, { t: "2026-01-02T14:45:00Z", o: 10, h: 11, l: 9, c: 10 }] } };
    const bars = parseAlpacaBars(json, "X", "intraday");
    expect(bars).toHaveLength(1);
    expect(bars[0]?.v).toBe(5);
  });

  it("handles empty or malformed bodies and reads the page token", () => {
    expect(parseAlpacaBars(null, "AAPL", "daily")).toEqual([]);
    expect(parseAlpacaBars({ bars: null }, "AAPL", "daily")).toEqual([]);
    expect(alpacaNextPageToken({ next_page_token: "abc" })).toBe("abc");
    expect(alpacaNextPageToken({ next_page_token: null })).toBeNull();
    expect(alpacaNextPageToken(undefined)).toBeNull();
  });
});

describe("Yahoo parser", () => {
  it("floors the open candle timestamp to the interval grid and tolerates null points", () => {
    const bars = parseYahooIntraday(fx("yahoo_aapl_30m_ext.json"), 30);
    expect(bars.length).toBeGreaterThan(10);
    expect(bars.every((b) => b.t % 1800 === 0)).toBe(true);
    expect(bars.every((b) => b.o > 0 && b.h >= b.l)).toBe(true);
    const gap = { chart: { result: [{ timestamp: [1800, 3600, 5400], indicators: { quote: [{ open: [1, null, 3], high: [2, null, 4], low: [1, null, 2], close: [2, null, 3], volume: [10, null, null] }] } }] } };
    const g = parseYahooIntraday(gap, 30);
    expect(g.map((b) => b.t)).toEqual([1800, 5400]);
    expect(g[1]?.v).toBe(0);
  });

  it("returns [] for an error body", () => {
    expect(parseYahooIntraday({ chart: { result: null, error: { code: "Not Found" } } }, 5)).toEqual([]);
  });
});

describe("Binance parser", () => {
  it("reads taker-buy base volume (index 9) for the real CVD", () => {
    const bars = parseBinanceKlines(fx("binance_btcusdt_4h.json"));
    expect(bars).toHaveLength(10);
    expect(bars[0]?.t).toBe(ts("2026-11-24T00:00:00Z"));
    expect(bars[0]).toMatchObject({ o: 61270.92, h: 61682.01, l: 59455.31, c: 60338.34, v: 4998.34183, tb: 2485.21798 });
    expect(bars.every((b) => (b.tb ?? -1) >= 0 && (b.tb ?? 0) <= b.v)).toBe(true);
  });

  it("ignores non-array bodies (e.g. the 451 geoblock error object)", () => {
    expect(parseBinanceKlines({ code: 0, msg: "Service unavailable from a restricted location" })).toEqual([]);
  });
});

describe("Coinbase parser", () => {
  it("maps [time, low, high, open, close, volume] and returns ascending bars", () => {
    const bars = parseCoinbaseCandles(fx("coinbase_btcusd_1h.json"));
    expect(bars).toHaveLength(33);
    expect(bars[0]?.t).toBe(ts("2026-11-24T00:00:00Z"));
    expect(bars.at(-1)?.t).toBe(ts("2026-11-25T08:00:00Z"));
    const last = bars.at(-1);
    expect(last).toMatchObject({ l: 58637.73, h: 59397.18, o: 58654.69, c: 59343.65 });
  });
});
