import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fx, ts } from "./fixture.test-util";

vi.mock("server-only", () => ({}));

import { ChartDataError, getDaily, getIntraday } from "./stock-data";

const NOW = Date.parse("2026-11-25T01:30:00Z"); // after the 2026-11-24 session: the recorded day is complete

function fakeFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  vi.stubEnv("ALPACA_API_KEY_ID", "test-id");
  vi.stubEnv("ALPACA_API_SECRET_KEY", "test-secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("getIntraday (Alpaca)", () => {
  it("sends the SIP/split request with credentials in headers only and 16-minute-old end", async () => {
    const f = fakeFetch(fx("alpaca_aapl_5min_ext.json"));
    await getIntraday({ symbol: "AAPL", tf: "5m", ext: true, source: "alpaca", nowMs: NOW }, f);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    const u = new URL(url);
    expect(u.searchParams.get("feed")).toBe("sip");
    expect(u.searchParams.get("adjustment")).toBe("split");
    expect(u.searchParams.get("timeframe")).toBe("5Min");
    expect(u.searchParams.get("end")).toBe("2026-11-25T01:14:00Z");
    expect(url).not.toContain("test-secret");
    expect((init.headers as Record<string, string>)["APCA-API-SECRET-KEY"]).toBe("test-secret");
  });

  it("returns the regular session only when Pre/Post is off, and all 192 bars when on", async () => {
    const off = await getIntraday({ symbol: "AAPL", tf: "5m", ext: false, source: "alpaca", nowMs: NOW }, fakeFetch(fx("alpaca_aapl_5min_ext.json")));
    const on = await getIntraday({ symbol: "AAPL", tf: "5m", ext: true, source: "alpaca", nowMs: NOW }, fakeFetch(fx("alpaca_aapl_5min_ext.json")));
    expect(off.bars).toHaveLength(78);
    expect(on.bars).toHaveLength(192);
    expect(off).toMatchObject({ source: "alpaca", delayMinutes: 15, label: "Alpaca SIP · −15 min", tf: "5m", symbol: "AAPL" });
  });

  it("asks for 30-minute bars to build 4h and returns session buckets", async () => {
    const f = fakeFetch(fx("alpaca_aapl_5min_ext.json")); // finer than needed: the aggregation is source-agnostic
    const p = await getIntraday({ symbol: "AAPL", tf: "4h", ext: false, source: "alpaca", nowMs: NOW }, f);
    expect(new URL((f.mock.calls[0] as [string])[0]).searchParams.get("timeframe")).toBe("30Min");
    expect(p.bars.map((b) => b.t)).toEqual([ts("2026-11-24T14:30:00Z"), ts("2026-11-24T18:30:00Z")]);
  });

  it("follows next_page_token", async () => {
    const first = { ...(fx("alpaca_aapl_5min_ext.json") as object), next_page_token: "p2" };
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(first), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ bars: { AAPL: [] }, next_page_token: null }), { status: 200 }));
    await getIntraday({ symbol: "AAPL", tf: "5m", ext: true, source: "alpaca", nowMs: NOW }, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(2);
    expect(new URL((f.mock.calls[1] as [string])[0]).searchParams.get("page_token")).toBe("p2");
  });

  it("fails with 503 without keys and 502 on provider errors, never leaking the key", async () => {
    vi.stubEnv("ALPACA_API_KEY_ID", "");
    await expect(getIntraday({ symbol: "AAPL", tf: "5m", ext: false, source: "alpaca", nowMs: NOW }, fakeFetch({}))).rejects.toMatchObject({ status: 503 });
    vi.stubEnv("ALPACA_API_KEY_ID", "test-id");
    const err = await getIntraday({ symbol: "AAPL", tf: "5m", ext: false, source: "alpaca", nowMs: NOW }, fakeFetch({ message: "forbidden" }, 403)).catch((e) => e);
    expect(err).toBeInstanceOf(ChartDataError);
    expect(err).toMatchObject({ status: 502 });
    expect(String(err.message)).not.toContain("test-secret");
  });
});

describe("getIntraday (Yahoo option)", () => {
  it("uses Yahoo with no Alpaca credentials and labels it as near real time", async () => {
    vi.stubEnv("ALPACA_API_KEY_ID", "");
    const f = fakeFetch(fx("yahoo_aapl_30m_ext.json"));
    const p = await getIntraday({ symbol: "AAPL", tf: "1h", ext: true, source: "yahoo", nowMs: Date.parse("2026-11-25T15:50:00Z") }, f);
    const u = new URL((f.mock.calls[0] as [string])[0]);
    expect(u.hostname).toBe("query1.finance.yahoo.com");
    expect(u.searchParams.get("interval")).toBe("30m");
    expect(u.searchParams.get("includePrePost")).toBe("true");
    expect(p).toMatchObject({ source: "yahoo", delayMinutes: 0, label: "Yahoo · casi real" });
    expect(p.bars.length).toBeGreaterThan(5);
  });

  it("never asks Yahoo for more than 59 days of sub-hour data", async () => {
    const f = fakeFetch(fx("yahoo_aapl_30m_ext.json"));
    const now = Date.parse("2026-11-25T15:50:00Z");
    await getIntraday({ symbol: "AAPL", tf: "4h", ext: false, source: "yahoo", nowMs: now }, f);
    const u = new URL((f.mock.calls[0] as [string])[0]);
    const days = (Number(u.searchParams.get("period2")) - Number(u.searchParams.get("period1"))) / 86400;
    expect(days).toBeLessThanOrEqual(59);
  });

  it("502 when Yahoo returns nothing", async () => {
    await expect(getIntraday({ symbol: "AAPL", tf: "5m", ext: false, source: "yahoo", nowMs: NOW }, fakeFetch({ chart: { result: null } }, 404))).rejects.toMatchObject({ status: 502 });
  });
});

describe("getDaily", () => {
  it("returns Alpaca 1Day bars, split-adjusted, including today's partial candle", async () => {
    const f = fakeFetch(fx("alpaca_aapl_1day_recent.json"));
    const p = await getDaily({ symbol: "AAPL", since: "2026-11-16", nowMs: Date.parse("2026-11-25T15:42:00Z") }, f);
    const u = new URL((f.mock.calls[0] as [string])[0]);
    expect(u.searchParams.get("timeframe")).toBe("1Day");
    expect(u.searchParams.get("adjustment")).toBe("split");
    expect(u.searchParams.get("start")).toBe("2026-11-16T00:00:00Z");
    expect(p.bars.at(-1)?.t).toBe(ts("2026-11-25T00:00:00Z"));
    expect(p).toMatchObject({ tf: "1d", ext: false, source: "alpaca" });
  });
});
