import { describe, expect, it } from "vitest";
import { ts } from "./fixture.test-util";
import { alpacaBarsUrl, alpacaEnd, INTRADAY_PLAN, parseChartQuery, sourceLabel, yahooIntradayUrl, yahooSymbol } from "./providers";

describe("Alpaca request construction", () => {
  it("always asks for the SIP feed with split adjustment (never IEX, never raw)", () => {
    const u = new URL(alpacaBarsUrl({ symbol: "AAPL", timeframe: "30Min", start: "2026-01-01T00:00:00Z", end: "2026-01-02T00:00:00Z" }));
    expect(u.origin + u.pathname).toBe("https://data.alpaca.markets/v2/stocks/bars");
    expect(u.searchParams.get("feed")).toBe("sip");
    expect(u.searchParams.get("adjustment")).toBe("split");
    expect(u.searchParams.get("symbols")).toBe("AAPL");
    expect(u.searchParams.get("timeframe")).toBe("30Min");
    expect(u.searchParams.get("page_token")).toBeNull();
    expect(new URL(alpacaBarsUrl({ symbol: "AAPL", timeframe: "1Day", start: "a", end: "b", pageToken: "tok" })).searchParams.get("page_token")).toBe("tok");
  });

  it("ends the request 16 minutes before now, truncated to the minute (free SIP needs >= 15)", () => {
    expect(alpacaEnd(Date.parse("2026-11-25T15:42:37.900Z"))).toBe("2026-11-25T15:26:00Z");
  });

  it("builds 1h and 4h from 30-minute bars and keeps 5m/15m native", () => {
    expect(INTRADAY_PLAN["1h"]).toMatchObject({ alpaca: "30Min", bucket: 60 });
    expect(INTRADAY_PLAN["4h"]).toMatchObject({ alpaca: "30Min", bucket: 240 });
    expect(INTRADAY_PLAN["5m"]).toMatchObject({ alpaca: "5Min", bucket: null });
    expect(INTRADAY_PLAN["15m"]).toMatchObject({ alpaca: "15Min", bucket: null });
  });
});

describe("intraday lookback: indicator warm-up without excessive paging", () => {
  // Upper bound of bars per request: weekdays in the lookback x slots per day of the SOURCE granularity (04:00-20:00 ET = 960 min).
  const weekdays = (days: number) => Math.ceil((days * 5) / 7);
  for (const tf of ["5m", "15m", "1h", "4h"] as const) {
    const plan = INTRADAY_PLAN[tf];
    it(`${tf}: one Alpaca page (limit 10 000) even with Pre/Post, and >= 400 regular-session bars to warm up SMA200 (${plan.alpaca})`, () => {
      const rawExt = weekdays(plan.lookbackDays) * (960 / plan.step);
      expect(rawExt).toBeLessThan(10_000);
      // Conservative: calendar days minus 4 weekdays of holidays, regular session only, then bucketed.
      const regularRaw = (weekdays(plan.lookbackDays) - 4) * (390 / plan.step);
      const finalBars = plan.bucket ? regularRaw / (plan.bucket / plan.step) : regularRaw;
      expect(finalBars).toBeGreaterThanOrEqual(400);
    });
  }
});

describe("Yahoo request construction", () => {
  it("maps share classes and the Pre/Post switch", () => {
    expect(yahooSymbol("BRK.B")).toBe("BRK-B");
    const u = new URL(yahooIntradayUrl({ symbol: "BRK.B", interval: "30m", fromMs: ts("2026-11-01T00:00:00Z") * 1000, toMs: ts("2026-11-25T00:00:00Z") * 1000, ext: true }));
    expect(u.pathname).toBe("/v8/finance/chart/BRK-B");
    expect(u.searchParams.get("includePrePost")).toBe("true");
    expect(u.searchParams.get("interval")).toBe("30m");
    expect(new URL(yahooIntradayUrl({ symbol: "AAPL", interval: "5m", fromMs: 0, toMs: 1000, ext: false })).searchParams.get("includePrePost")).toBe("false");
  });
});

describe("query validation (allow-lists)", () => {
  const q = (s: string) => parseChartQuery(new URLSearchParams(s));

  it("accepts valid stock queries and normalises the symbol", () => {
    expect(q("symbol=aapl&tf=5m")).toEqual({ ok: true, query: { symbol: "AAPL", tf: "5m", ext: false, since: "2016-01-01" } });
    expect(q("symbol=BRK-B&tf=1d&since=2026-11-18&ext=1")).toEqual({ ok: true, query: { symbol: "BRK.B", tf: "1d", ext: true, since: "2026-11-18" } });
  });

  it("clamps `since` to the Alpaca history start", () => {
    expect(q("symbol=SPY&tf=1d&since=2010-01-01")).toMatchObject({ ok: true, query: { since: "2016-01-01" } });
  });

  it("rejects crypto symbols, bad symbols, bad timeframes and bad dates", () => {
    expect(q("symbol=BTCUSDT&tf=4h")).toMatchObject({ ok: false, error: expect.stringContaining("cripto") });
    for (const bad of ["symbol=&tf=5m", "symbol=AAPL%3Bdrop&tf=5m", "symbol=../etc&tf=5m", "symbol=TOOLONGSYM&tf=5m", "symbol=AAPL&tf=1w", "symbol=AAPL&tf=", "symbol=AAPL&tf=1d&since=yesterday", "symbol=AAPL&tf=1d&since=2026-13-45"]) {
      expect(q(bad).ok, bad).toBe(false);
    }
  });
});

describe("badge text", () => {
  it("states source and real delay", () => {
    expect(sourceLabel("alpaca")).toEqual({ delayMinutes: 15, label: "Alpaca SIP · −15 min" });
    expect(sourceLabel("yahoo")).toEqual({ delayMinutes: 0, label: "Yahoo · casi real" });
  });
});
