import { describe, expect, it, vi } from "vitest";
import { activeFor, parseChartState, TF_OPTIONS } from "./chart-state";
import { isMacroSymbol, MACRO, macroSpec, searchMacro, yahooDailyUrl } from "./macro";
import { parseYahooDaily } from "./parsers";
import { parseChartQuery } from "./providers";
import { parseQuoteSymbols, quoteFromYahooDaily } from "./quotes";
import { normalizeSymbol } from "./symbols";

vi.mock("server-only", () => ({}));
import { getQuotes } from "./quotes-data";
import { getChartPayload, getMacroDaily } from "./stock-data";

// A trimmed answer of Yahoo `v8/finance/chart/^VIX?interval=1d` (Chicago exchange time, gmtoffset -21600): three sessions and a holiday with null prices.
const DAY = 86_400;
const T = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const yahoo = (ts: number[], q: Record<string, (number | null)[]>, gmtoffset = -21600) => ({ chart: { result: [{ meta: { gmtoffset, symbol: "^VIX" }, timestamp: ts, indicators: { quote: [q] } }] } });
const VIX = yahoo([T("2026-11-23") + 8 * 3600, T("2026-11-24") + 8 * 3600, T("2026-11-25") + 8 * 3600, T("2026-11-26") + 8 * 3600], {
  open: [20.1, 21.0, null, 27.9],
  high: [21.4, 28.9, null, 28.4],
  low: [19.8, 20.5, null, 26.6],
  close: [20.52, 28.29, null, 26.87],
  volume: [0, 0, null, 0],
});
const ok = (body: unknown) => ({ status: 200, json: async () => body, text: async () => JSON.stringify(body) }) as Response;

describe("macro catalogue", () => {
  it("aliases are URL-safe, unique and never collide with an index member or ETF ticker used elsewhere", () => {
    for (const [alias, spec] of Object.entries(MACRO)) {
      expect(alias).toMatch(/^[A-Z0-9]{3,5}$/);
      expect(spec.yahoo.length).toBeGreaterThan(2);
    }
    for (const risky of ["GOLD", "CL", "SI", "WTI", "OIL"]) expect(isMacroSymbol(risky)).toBe(false);
    expect(macroSpec("VIX")).toMatchObject({ yahoo: "^VIX", category: "volatilidad" });
    expect(macroSpec("US10Y")).toMatchObject({ yahoo: "^TNX", unit: "%" });
    expect(macroSpec("XAU")?.name).toMatch(/Oro/);
    expect(macroSpec("AAPL")).toBeNull();
    expect(isMacroSymbol("toString")).toBe(false); // an inherited property is not a symbol
  });

  it("the request URL comes from the catalogue (the ticker is encoded) and unknown aliases give none", () => {
    const url = yahooDailyUrl("VIX", 1_700_000_000_000, 1_700_100_000_000);
    expect(url).toContain("/v8/finance/chart/%5EVIX?");
    expect(url).toContain("interval=1d");
    expect(yahooDailyUrl("../../etc", 0, 1)).toBeNull();
    expect(yahooDailyUrl("GC=F", 0, 1)).toBeNull(); // only aliases, never a raw Yahoo ticker
  });

  it("search finds them by alias, Spanish name or keyword", () => {
    expect(searchMacro("vix").map((x) => x.symbol)).toEqual(["VIX", "VIX3M"]);
    expect(searchMacro("oro")[0]?.symbol).toBe("XAU");
    expect(searchMacro("bonos").map((x) => x.symbol)).toEqual(["US3M", "US5Y", "US10Y", "US30Y"]);
    expect(searchMacro("   ")).toEqual([]);
    expect(searchMacro("zzzz")).toEqual([]);
  });

  it("symbols: aliases are valid chart symbols; anything else keeps the old rules", () => {
    expect(normalizeSymbol("vix")).toBe("VIX");
    expect(normalizeSymbol("us10y")).toBe("US10Y");
    expect(normalizeSymbol("brk-b")).toBe("BRK.B");
    expect(normalizeSymbol("US10X")).toBeNull();
    expect(normalizeSymbol("^VIX")).toBeNull();
  });
});

describe("Yahoo daily parser", () => {
  it("stamps each candle at UTC midnight of its EXCHANGE date, drops null days, keeps zero volume", () => {
    const bars = parseYahooDaily(VIX);
    expect(bars.map((b) => b.t)).toEqual([T("2026-11-23"), T("2026-11-24"), T("2026-11-26")]);
    expect(bars[1]).toEqual({ t: T("2026-11-24"), o: 21, h: 28.9, l: 20.5, c: 28.29, v: 0 });
    expect(bars.every((b) => b.t % DAY === 0)).toBe(true);
  });

  it("a timestamp just after local midnight belongs to that local day, not the UTC one", () => {
    const j = yahoo([T("2026-11-24") + 1 * 3600], { open: [4], high: [4.1], low: [3.9], close: [4.05], volume: [null] }, 28_800); // UTC+8: 09:00 local on the 24th
    expect(parseYahooDaily(j)[0]?.t).toBe(T("2026-11-24"));
    const j2 = yahoo([T("2026-11-24") + 3 * 3600], { open: [4], high: [4.1], low: [3.9], close: [4.05], volume: [1] }, -21600); // 21:00 local on the 23rd
    expect(parseYahooDaily(j2)[0]?.t).toBe(T("2026-11-23"));
  });

  it("garbage in, nothing out (never throws)", () => {
    for (const bad of [null, {}, { chart: {} }, { chart: { result: [] } }, { chart: { result: [{ timestamp: [1] }] } }, "x", 7]) expect(parseYahooDaily(bad)).toEqual([]);
    expect(parseYahooDaily(yahoo([T("2026-11-23")], { open: [-1], high: [1], low: [-2], close: [0], volume: [0] }))).toEqual([]);
  });
});

describe("macro quotes and routes", () => {
  it("the quote is the last candle against the one before it", () => {
    const q = quoteFromYahooDaily(VIX, "VIX");
    expect(q).toMatchObject({ symbol: "VIX", last: 26.87, base: 28.29, source: "yahoo", basis: "1d" });
    expect(q?.chgPct).toBeCloseTo((26.87 / 28.29 - 1) * 100, 10);
    expect(quoteFromYahooDaily({}, "VIX")).toBeNull();
  });

  it("/api/chart-data accepts an alias on 1d only; /api/chart-quotes accepts aliases next to tickers", () => {
    const sp = (q: string) => new URLSearchParams(q);
    expect(parseChartQuery(sp("symbol=vix&tf=1d"))).toMatchObject({ ok: true, query: { symbol: "VIX", tf: "1d" } });
    expect(parseChartQuery(sp("symbol=VIX&tf=15m"))).toMatchObject({ ok: false, error: expect.stringMatching(/velas diarias/) });
    expect(parseChartQuery(sp("symbol=%5EVIX&tf=1d"))).toMatchObject({ ok: false });
    expect(parseQuoteSymbols(sp("symbols=AAPL,vix,us10y,brk-b"))).toEqual({ ok: true, symbols: ["AAPL", "VIX", "US10Y", "BRK.B"] });
    expect(parseQuoteSymbols(sp("symbols=%5EVIX"))).toMatchObject({ ok: false });
  });

  it("getMacroDaily reads Yahoo through the catalogue and labels the source; no data is an error, never an empty chart", async () => {
    const f = vi.fn().mockResolvedValue(ok(VIX));
    const p = await getMacroDaily({ symbol: "VIX", since: "2016-01-01", nowMs: Date.parse("2026-11-26T12:00:00Z") }, f as unknown as typeof fetch);
    expect(p).toMatchObject({ symbol: "VIX", tf: "1d", source: "yahoo", label: "Yahoo Finance · velas diarias", delayMinutes: 0 });
    expect(p.bars).toHaveLength(3);
    expect((f.mock.calls[0] as [string])[0]).toContain("%5EVIX");
    await expect(getMacroDaily({ symbol: "VIX", since: "2016-01-01", nowMs: 1 }, vi.fn().mockResolvedValue(ok({})) as unknown as typeof fetch)).rejects.toMatchObject({ status: 502 });
    await expect(getMacroDaily({ symbol: "AAPL", since: "2016-01-01", nowMs: 1 }, vi.fn() as unknown as typeof fetch)).rejects.toMatchObject({ status: 400 });
    await expect(getChartPayload({ symbol: "VIX", tf: "15m", ext: false, since: "2016-01-01" })).rejects.toMatchObject({ status: 400 });
  });

  it("getQuotes: macro-only needs no Alpaca key; a macro failure only leaves that symbol out", async () => {
    delete process.env.ALPACA_API_KEY_ID;
    delete process.env.ALPACA_API_SECRET_KEY;
    const f = vi.fn().mockImplementation(async (url: string) => (url.includes("%5ETNX") ? ({ status: 429, json: async () => ({}) } as Response) : ok(VIX)));
    const r = await getQuotes(["VIX", "US10Y"], f as unknown as typeof fetch);
    expect(r.payload.quotes.map((q) => q.symbol)).toEqual(["VIX"]);
    expect(r.payload.missing).toEqual(["US10Y"]);
    for (const [url, init] of f.mock.calls as [string, RequestInit][]) {
      expect(url).toContain("query1.finance.yahoo.com");
      expect(JSON.stringify(init.headers)).not.toMatch(/APCA/);
    }
  });
});

describe("macro series in the chart state", () => {
  it("only daily candles or longer, and the stock-only layers and volume panes are not drawn", () => {
    expect(TF_OPTIONS("stock", "VIX")).toEqual(["1d", "1w", "1M", "3M"]);
    expect(TF_OPTIONS("stock", "AAPL")).toContain("15m");
    expect(parseChartState({ tf: "15m" }, "VIX").tf).toBe("1d");
    expect(parseChartState({ tf: "1w" }, "VIX").tf).toBe("1w");
    const ind = ["sma50", "rvol", "qsig", "vp", "rsi", "cvd"] as const;
    expect([...activeFor(ind, "stock", "1d", "VIX")]).toEqual(["sma50", "rsi"]);
    expect([...activeFor(ind, "stock", "1d", "NVDA")]).toEqual(["sma50", "rvol", "qsig", "vp", "rsi", "cvd"]);
    expect([...activeFor(ind, "stock", "1d")]).toHaveLength(6); // no symbol given: unchanged behaviour
  });
});
