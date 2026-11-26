import { describe, expect, it } from "vitest";
import { applyLiveBar, binanceKlinesUrl, binanceWsUrl, coinbaseCandlesUrl, coinbaseForTf, coinbaseGranularity, coinbaseWindows, mergePages, parseBinanceKlineEvent } from "./crypto";
import { fx, ts } from "./fixture.test-util";
import { premiumIndex } from "./indicators/panes";
import { ALL_INDICATORS, carryState, defaultChartState, isAvailable, parseChartState, serializeChartState } from "./chart-state";
import { SNAP_DAYS, signalMarkers, snapToBar } from "./markers";
import { parseBinanceKlines, parseCoinbaseCandles } from "./parsers";
import { AUTO_REFRESH_MS, autoRefreshAllowed, autoRefreshDue, cooldownLeftMs, MANUAL_COOLDOWN_MS, refreshIdleReason } from "./refresh";
import { defaultBenchmark, isCryptoSymbol, normalizeSymbol, symbolKind } from "./symbols";
import { cvdZone, periodKey, replaceTail, viewBars } from "./timeframes";
import type { Bar } from "./types";

const b = (iso: string, c: number, v = 1): Bar => ({ t: ts(iso), o: c, h: c, l: c, c, v });

describe("timeframes", () => {
  it("periodKey aligns stock weeks (Friday) with crypto weeks (Monday), months and quarters", () => {
    const fri = ts("2026-11-20T00:00:00Z");
    const mon = ts("2026-11-16T00:00:00Z");
    expect(periodKey(fri, "1w")).toBe(mon);
    expect(periodKey(mon, "1w")).toBe(mon);
    expect(periodKey(ts("2026-11-22T00:00:00Z"), "1w")).toBe(mon); // Sunday belongs to the same Monday-based week
    expect(periodKey(ts("2026-11-20T00:00:00Z"), "1M")).toBe(ts("2026-11-01T00:00:00Z"));
    expect(periodKey(ts("2026-11-20T00:00:00Z"), "3M")).toBe(ts("2026-10-01T00:00:00Z"));
    expect(periodKey(ts("2026-11-20T15:30:00Z"), "1d")).toBe(ts("2026-11-20T00:00:00Z"));
    expect(periodKey(ts("2026-11-20T15:30:00Z"), "4h")).toBe(ts("2026-11-20T15:30:00Z"));
  });

  it("viewBars builds 1W/1M/3M from daily stock bars and keeps native crypto klines", () => {
    const d = [b("2026-01-26T00:00:00Z", 1), b("2026-01-30T00:00:00Z", 2), b("2026-02-02T00:00:00Z", 3), b("2026-04-01T00:00:00Z", 4)];
    expect(viewBars(d, "1d", "stock")).toBe(d);
    expect(viewBars(d, "1w", "stock")).toHaveLength(3);
    expect(viewBars(d, "1M", "stock")).toHaveLength(3);
    expect(viewBars(d, "3M", "stock")).toHaveLength(2);
    expect(viewBars(d, "1w", "crypto")).toBe(d);
    expect(viewBars(d, "3M", "crypto")).toHaveLength(2); // from monthly klines
  });

  it("replaceTail swaps the refreshed tail and keeps the history", () => {
    const base = [b("2026-11-18T00:00:00Z", 1), b("2026-11-19T00:00:00Z", 2), b("2026-11-20T00:00:00Z", 3)];
    const tail = [b("2026-11-20T00:00:00Z", 9), b("2026-11-23T00:00:00Z", 10)];
    expect(replaceTail(base, tail).map((x) => x.c)).toEqual([1, 2, 9, 10]);
    expect(replaceTail(base, [])).toBe(base);
  });

  it("CVD zone: New York for intraday stocks, UTC for daily stocks and all crypto", () => {
    expect(cvdZone("stock", "5m")).toBe("ET");
    expect(cvdZone("stock", "1d")).toBe("UTC");
    expect(cvdZone("crypto", "4h")).toBe("UTC");
  });
});

describe("symbols", () => {
  it("normalises tickers and crypto, rejects junk", () => {
    expect(normalizeSymbol("aapl")).toBe("AAPL");
    expect(normalizeSymbol("BRK-B")).toBe("BRK.B");
    expect(normalizeSymbol("btcusdt")).toBe("BTCUSDT");
    for (const bad of ["", "TOOLONGSYMBOL", "A;B", "../x", "SOLUSDT"]) expect(normalizeSymbol(bad), bad).toBeNull();
    expect(isCryptoSymbol("ETHUSDT")).toBe(true);
    expect(symbolKind("AAPL")).toBe("stock");
    expect(defaultBenchmark("ETHUSDT")).toBe("BTCUSDT");
    expect(defaultBenchmark("NVDA")).toBe("SPY");
  });
});

describe("crypto helpers (browser-side)", () => {
  it("builds Binance REST and WebSocket URLs (3M uses the monthly kline)", () => {
    const u = new URL(binanceKlinesUrl({ base: "https://api.binance.com", symbol: "BTCUSDT", tf: "3M", limit: 5000, endTimeMs: 123 }));
    expect(u.searchParams.get("interval")).toBe("1M");
    expect(u.searchParams.get("limit")).toBe("1000");
    expect(u.searchParams.get("endTime")).toBe("123");
    expect(binanceWsUrl("ETHUSDT", "4h")).toBe("wss://stream.binance.com:9443/ws/ethusdt@kline_4h");
  });

  it("parses a live kline message with the taker-buy volume and the closed flag", () => {
    const msg = { e: "kline", k: { t: 1795608000000, o: "100", h: "110", l: "90", c: "105", v: "10", V: "6", x: false } };
    expect(parseBinanceKlineEvent(msg)).toEqual({ bar: { t: 1795608000, o: 100, h: 110, l: 90, c: 105, v: 10, tb: 6 }, closed: false });
    expect(parseBinanceKlineEvent({ e: "aggTrade" })).toBeNull();
    expect(parseBinanceKlineEvent(null)).toBeNull();
    expect(parseBinanceKlineEvent({ e: "kline", k: { t: 1, o: "x", h: "1", l: "1", c: "1", v: "1", V: "1", x: true } })).toBeNull();
  });

  it("applyLiveBar replaces the open candle, appends a new one and ignores stale ones", () => {
    const base = [b("2026-11-24T00:00:00Z", 1), b("2026-11-24T04:00:00Z", 2)];
    expect(applyLiveBar(base, b("2026-11-24T04:00:00Z", 5)).map((x) => x.c)).toEqual([1, 5]);
    expect(applyLiveBar(base, b("2026-11-24T08:00:00Z", 7)).map((x) => x.c)).toEqual([1, 2, 7]);
    expect(applyLiveBar(base, b("2026-11-23T00:00:00Z", 9))).toBe(base);
    expect(applyLiveBar([], b("2026-11-24T00:00:00Z", 1))).toHaveLength(1);
  });

  it("mergePages de-duplicates and orders history pages", () => {
    const merged = mergePages([[b("2026-11-03T00:00:00Z", 3), b("2026-11-04T00:00:00Z", 4)], [b("2026-11-01T00:00:00Z", 1), b("2026-11-03T00:00:00Z", 33)]]);
    expect(merged.map((x) => x.c)).toEqual([1, 33, 4]);
  });

  it("Coinbase URLs and 300-candle windows (newest first)", () => {
    expect(coinbaseGranularity("4h")).toBe(3600);
    expect(coinbaseGranularity("1w")).toBe(86400);
    expect(coinbaseCandlesUrl({ product: "BTC-USD", granularity: 3600, startSec: ts("2026-11-24T00:00:00Z"), endSec: ts("2026-11-25T00:00:00Z") })).toBe(
      "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600&start=2026-11-24T00:00:00Z&end=2026-11-25T00:00:00Z",
    );
    const w = coinbaseWindows(0, 3600 * 700, 3600);
    expect(w).toHaveLength(3);
    expect(w[0]).toEqual({ startSec: 3600 * 400, endSec: 3600 * 700 });
    expect(w.every((x) => (x.endSec - x.startSec) / 3600 <= 300)).toBe(true);
    expect(coinbaseWindows(10, 10, 3600)).toEqual([]);
  });

  it("4H premium from recorded fixtures: Coinbase 1h -> UTC 4h blocks, aligned with Binance 4h", () => {
    const binance = parseBinanceKlines(fx("binance_btcusdt_4h.json"));
    const cb4 = coinbaseForTf(parseCoinbaseCandles(fx("coinbase_btcusd_1h.json")), "4h");
    expect(cb4.every((x) => x.t % (4 * 3600) === 0)).toBe(true);
    const prem = premiumIndex(binance, cb4, (t) => periodKey(t, "4h"));
    const real = prem.filter((x): x is number => x !== null);
    expect(real.length).toBeGreaterThan(4);
    expect(real.every((x) => Math.abs(x) < 2)).toBe(true); // USD vs USDT: a fraction of a percent
  });

  it("weekly/monthly Coinbase candles are keyed by period start, matching Binance", () => {
    const daily = [b("2026-11-16T00:00:00Z", 10), b("2026-11-20T00:00:00Z", 12), b("2026-11-23T00:00:00Z", 9)];
    const w = coinbaseForTf(daily, "1w");
    expect(w.map((x) => x.t)).toEqual([ts("2026-11-16T00:00:00Z"), ts("2026-11-23T00:00:00Z")]);
    expect(w[0]?.c).toBe(12);
    expect(coinbaseForTf(daily, "1M")).toHaveLength(1);
    expect(coinbaseForTf(daily, "3M")[0]?.t).toBe(ts("2026-10-01T00:00:00Z"));
    expect(coinbaseForTf([], "1w")).toEqual([]);
  });
});

describe("refresh rules (5 minutes, visible tab, market hours)", () => {
  const open = Date.parse("2026-11-25T15:00:00Z"); // Wednesday 10:00 ET
  const base = { mode: "5min" as const, visible: true, nowMs: open, ext: false, crypto: false };

  it("runs only with the 5-min mode, a visible tab, a stock and the market open", () => {
    expect(autoRefreshAllowed(base)).toBe(true);
    expect(autoRefreshAllowed({ ...base, mode: "manual" })).toBe(false);
    expect(autoRefreshAllowed({ ...base, visible: false })).toBe(false);
    expect(autoRefreshAllowed({ ...base, crypto: true })).toBe(false);
    expect(autoRefreshAllowed({ ...base, nowMs: Date.parse("2026-11-28T15:00:00Z") })).toBe(false); // Saturday
  });

  it("Pre/Post extends the hours to 04:00-20:00 ET", () => {
    const pre = Date.parse("2026-11-25T11:00:00Z"); // 06:00 ET
    expect(autoRefreshAllowed({ ...base, nowMs: pre })).toBe(false);
    expect(autoRefreshAllowed({ ...base, nowMs: pre, ext: true })).toBe(true);
  });

  it("is due exactly after 5 minutes", () => {
    expect(autoRefreshDue({ ...base, lastMs: open - AUTO_REFRESH_MS + 1 })).toBe(false);
    expect(autoRefreshDue({ ...base, lastMs: open - AUTO_REFRESH_MS })).toBe(true);
    expect(autoRefreshDue({ ...base, lastMs: open - AUTO_REFRESH_MS, visible: false })).toBe(false);
  });

  it("manual cooldown is 15 s", () => {
    expect(MANUAL_COOLDOWN_MS).toBe(15_000);
    expect(cooldownLeftMs(null, open)).toBe(0);
    expect(cooldownLeftMs(open - 5_000, open)).toBe(10_000);
    expect(cooldownLeftMs(open - 15_000, open)).toBe(0);
    expect(cooldownLeftMs(open + 5_000, open)).toBe(15_000); // clock moved back: never negative or beyond the cooldown
  });

  it("explains why auto-refresh is idle", () => {
    expect(refreshIdleReason(base)).toBeNull();
    expect(refreshIdleReason({ ...base, visible: false })).toContain("oculta");
    expect(refreshIdleReason({ ...base, nowMs: Date.parse("2026-11-28T15:00:00Z") })).toContain("cerrado");
    expect(refreshIdleReason({ ...base, crypto: true })).toContain("WebSocket");
    expect(refreshIdleReason({ ...base, mode: "manual" })).toBeNull();
  });
});

describe("URL state", () => {
  it("defaults: 1D, linear for stocks and log for crypto, SMA50/200 + RVOL + RSI", () => {
    expect(defaultChartState("AAPL")).toMatchObject({ tf: "1d", scale: "lin", ind: ["sma50", "sma200", "rvol", "rsi"], bench: "SPY", ext: false, refresh: "5min", av: [], vpm: "vr", vpr: null, ph: "c" });
    expect(defaultChartState("BTCUSDT").scale).toBe("log");
  });

  it("round-trips every non-default combination", () => {
    const s = { tf: "1w" as const, scale: "log" as const, ind: ["sma20", "bb", "gc", "cvd", "sqz"] as never, bench: "QQQ" as const, ext: true, refresh: "manual" as const, cvd: "week" as const, ats: 3 as const, av: [1700000000, 1710000000], vpm: "fr" as const, vpr: [1690000000, 1700000000] as [number, number], ph: "n" as const };
    expect(parseChartState(new URLSearchParams(serializeChartState(s, "NVDA")), "NVDA")).toEqual(s);
    expect(serializeChartState(defaultChartState("NVDA"), "NVDA")).toBe("");
  });

  it("an empty `ind=` is the clean preset, an absent one is the default", () => {
    expect(parseChartState({ ind: "" }, "AAPL").ind).toEqual([]);
    expect(parseChartState({}, "AAPL").ind).toEqual(["sma50", "sma200", "rvol", "rsi"]);
    const clean = { ...defaultChartState("AAPL"), ind: [] };
    expect(parseChartState(new URLSearchParams(serializeChartState(clean, "AAPL")), "AAPL").ind).toEqual([]);
  });

  it("drops unknown ids and the crypto-only premium on stocks; keeps it on crypto", () => {
    expect(parseChartState({ ind: "sma50,hack,prem,sma50" }, "AAPL").ind).toEqual(["sma50"]);
    expect(parseChartState({ ind: "prem,cvd" }, "BTCUSDT").ind).toEqual(["prem", "cvd"]);
    expect(isAvailable("prem", "stock")).toBe(false);
    expect(ALL_INDICATORS).toContain("lrb");
  });

  it("falls back on invalid values and restricts crypto to its timeframes", () => {
    const s = parseChartState({ tf: "99", scale: "x", bench: "AAPL", cvd: "yearly", ats: "9", ref: "?", ext: "yes" }, "NVDA");
    expect(s).toMatchObject({ tf: "1d", scale: "lin", bench: "SPY", cvd: "session", ats: 2, refresh: "5min", ext: false });
    expect(parseChartState({ tf: "5m" }, "BTCUSDT").tf).toBe("1d");
    expect(parseChartState({ tf: "4h" }, "BTCUSDT").tf).toBe("4h");
    expect(parseChartState({ bench: "BTCUSDT" }, "BTCUSDT").bench).toBe("SPY"); // never itself
  });

  it("carries the state to another asset, dropping what does not exist there", () => {
    const s = { ...defaultChartState("BTCUSDT"), tf: "4h" as const, ind: ["prem", "cvd", "sma50"] as never, scale: "lin" as const };
    expect(carryState(s, "BTCUSDT", "AAPL")).toBe("tf=4h&ind=cvd%2Csma50");
    expect(carryState(defaultChartState("AAPL"), "AAPL", "MSFT")).toBe("");
    const stock = { ...defaultChartState("AAPL"), tf: "5m" as const };
    expect(carryState(stock, "AAPL", "BTCUSDT")).toBe(""); // 5m does not exist for crypto and the scale follows the target's default (log)
  });

  it("accepts plain objects (Next searchParams) with array values", () => {
    expect(parseChartState({ tf: ["4h", "1d"] }, "AAPL").tf).toBe("4h");
  });
});

describe("Señales Radar overlay markers", () => {
  const sigs = [
    { id: "a", as_of: "2026-10-30", blocked_by: null, stop0: 90 },
    { id: "b", as_of: "2026-09-04", blocked_by: "V2", stop0: 80 },
  ];
  const ev = (signal_id: string, type: string, tsv: string, price: number | null = null, detail: Record<string, unknown> | null = null) => ({ signal_id, ts: tsv, type, price, detail });

  it("emits signal, fill and exit markers in date order, with the shadow rule", () => {
    const m = signalMarkers(sigs, [ev("a", "TRIGGERED", "2026-11-03T15:00:00Z", 100), ev("a", "CLOSED", "2026-11-20T21:00:00Z", 110, { rule: "X1" })]);
    expect(m).toEqual([
      { date: "2026-09-04", text: "sombra V2", kind: "signal" },
      { date: "2026-10-30", text: "señal", kind: "signal" },
      { date: "2026-11-03", text: "compra", kind: "fill" },
      { date: "2026-11-20", text: "X1", kind: "exit" },
    ]);
    expect(signalMarkers([], [])).toEqual([]);
  });

  it("snaps a date to the first bar at or after it, within the timeframe tolerance", () => {
    const times = ["2026-11-02", "2026-11-03", "2026-11-04"].map((d) => ts(`${d}T00:00:00Z`));
    expect(snapToBar(times, "2026-11-03", "1d")).toBe(times[1]);
    expect(snapToBar(times, "2026-10-31", "1d")).toBe(times[0]); // weekend before the first bar, inside the 5-day tolerance
    expect(snapToBar(times, "2026-10-01", "1d")).toBeNull();
    expect(snapToBar(times, "2026-12-01", "1d")).toBeNull();
    expect(snapToBar([], "2026-11-03", "1d")).toBeNull();
    expect(SNAP_DAYS["3M"]).toBeGreaterThan(SNAP_DAYS["1M"]);
  });

  it("intraday charts put the marker on the first bar of that session", () => {
    const times = [ts("2026-11-03T14:30:00Z"), ts("2026-11-03T14:35:00Z"), ts("2026-11-04T14:30:00Z")];
    expect(snapToBar(times, "2026-11-04", "5m")).toBe(times[2]);
    expect(snapToBar(times, "2026-11-03", "5m")).toBe(times[0]);
  });
});
