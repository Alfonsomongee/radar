import { describe, expect, it } from "vitest";
import { fx } from "./fixture.test-util";
import { alpacaQuotesUrl, binanceTickerUrl, parseQuoteSymbols, quotesFromAlpaca, quotesFromBinance } from "./quotes";
import {
  addSymbol,
  DEFAULT_WATCHLIST,
  groupOf,
  grouped,
  loadWatchlist,
  MAX_WATCHLIST,
  parseWatchlist,
  removeSymbol,
  resetWatchlist,
  saveWatchlist,
  serializeWatchlist,
  type StorageLike,
  WATCHLIST_KEY,
} from "./watchlist";

const fake = (initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } => {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};

describe("watchlist: first-run list, groups, add and remove", () => {
  it("starts with the default institutional watchlist, all valid and unique", () => {
    expect(DEFAULT_WATCHLIST).toContain("NVDA");
    expect(DEFAULT_WATCHLIST).toContain("BTCUSDT");
    expect(new Set(DEFAULT_WATCHLIST).size).toBe(DEFAULT_WATCHLIST.length);
    expect(DEFAULT_WATCHLIST.every((s) => parseWatchlist(serializeWatchlist([s]))?.[0] === s)).toBe(true);
    for (const unsupported of ["NDX", "SPX", "RUT", "GOLD", "DXY", "VIX", "US10Y", "BTCUSD"]) expect(DEFAULT_WATCHLIST).not.toContain(unsupported);
  });
  it("groups stocks and crypto, keeping the order added and leaving empty groups out", () => {
    expect(grouped(["AAPL", "BTCUSDT", "NVDA", "ETHUSDT"])).toEqual([
      { group: "stocks", symbols: ["AAPL", "NVDA"] },
      { group: "crypto", symbols: ["BTCUSDT", "ETHUSDT"] },
    ]);
    expect(grouped(["BTCUSDT"])).toEqual([{ group: "crypto", symbols: ["BTCUSDT"] }]);
    expect(grouped([])).toEqual([]);
    expect(groupOf("SLV")).toBe("stocks");
    expect(groupOf("ETHUSDT")).toBe("crypto");
  });
  it("adds a normalised ticker at the end; repeated, invalid or over-limit input changes nothing and says why", () => {
    expect(addSymbol(["AAPL"], " nvda ")).toEqual({ list: ["AAPL", "NVDA"], added: "NVDA", error: null });
    expect(addSymbol([], "brk-b").added).toBe("BRK.B");
    expect(addSymbol([], "btcusdt").added).toBe("BTCUSDT");
    const dup = addSymbol(["AAPL"], "aapl");
    expect(dup).toMatchObject({ list: ["AAPL"], added: null });
    expect(dup.error).toMatch(/ya está/);
    for (const bad of ["", "  ", "SPX500", "BTCUSD", "DOGEUSDT", "A B", "<script>", "NASDAQ:AAPL"]) {
      const r = addSymbol(["AAPL"], bad);
      expect(r.added, bad).toBeNull();
      expect(r.list).toEqual(["AAPL"]);
      expect(r.error, bad).toBeTruthy();
    }
    const full = Array.from({ length: MAX_WATCHLIST }, (_, i) => `A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`);
    expect(addSymbol(full, "NVDA").error).toMatch(/hasta 60/);
  });
  it("removes any symbol, including the last one, without touching the rest", () => {
    expect(removeSymbol(["A", "B", "C"], "B")).toEqual(["A", "C"]);
    expect(removeSymbol(["A"], "A")).toEqual([]);
    expect(removeSymbol(["A"], "Z")).toEqual(["A"]);
  });
});

describe("watchlist: localStorage", () => {
  it("round-trips, keeps the order and treats an emptied list as a real choice", () => {
    const s = fake();
    expect(loadWatchlist(s)).toEqual([...DEFAULT_WATCHLIST]); // nothing stored: first-run list
    expect(saveWatchlist(s, ["TSLA", "AAPL"])).toBe(true);
    expect(s.map.has(WATCHLIST_KEY)).toBe(true);
    expect(loadWatchlist(s)).toEqual(["TSLA", "AAPL"]);
    saveWatchlist(s, []);
    expect(loadWatchlist(s)).toEqual([]); // the user removed everything: do not bring the default back
    expect(resetWatchlist(s)).toBe(true);
    expect(loadWatchlist(s)).toEqual([...DEFAULT_WATCHLIST]);
  });
  it("corrupt, empty, foreign or old-version content falls back to the default list instead of throwing", () => {
    for (const raw of [null, undefined, "", "nope", "{", "null", "[]", '{"v":0,"symbols":["AAPL"]}', '{"v":2,"symbols":["AAPL"]}', '{"v":1}', '{"v":1,"symbols":"AAPL"}']) {
      expect(parseWatchlist(raw), String(raw)).toBeNull();
      expect(loadWatchlist(fake({ [WATCHLIST_KEY]: String(raw) })), String(raw)).toEqual([...DEFAULT_WATCHLIST]);
    }
  });
  it("drops invalid, repeated and non-string entries but keeps the valid ones", () => {
    expect(parseWatchlist('{"v":1,"symbols":["aapl","AAPL","SPX500",5,null,"btcusdt","brk-b"]}')).toEqual(["AAPL", "BTCUSDT", "BRK.B"]);
  });
  it("survives a storage that refuses to read or write", () => {
    const broken: StorageLike = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("denied"); } };
    expect(loadWatchlist(broken)).toEqual([...DEFAULT_WATCHLIST]);
    expect(saveWatchlist(broken, ["AAPL"])).toBe(false);
    expect(resetWatchlist(broken)).toBe(false);
    expect(saveWatchlist(null, ["AAPL"])).toBe(false);
    expect(loadWatchlist(null)).toEqual([...DEFAULT_WATCHLIST]);
  });
});

describe("quotes: request validation and URLs", () => {
  const sp = (s: string) => new URLSearchParams({ symbols: s });
  it("accepts stocks and ETFs, normalises share classes, removes repeats", () => {
    expect(parseQuoteSymbols(sp("aapl, nvda ,AAPL,brk-b"))).toEqual({ ok: true, symbols: ["AAPL", "NVDA", "BRK.B"] });
  });
  it("rejects empty, malformed, crypto and oversized requests (nothing is forwarded raw)", () => {
    expect(parseQuoteSymbols(new URLSearchParams())).toMatchObject({ ok: false });
    expect(parseQuoteSymbols(sp(",,"))).toMatchObject({ ok: false });
    expect(parseQuoteSymbols(sp("AAPL,../etc/passwd"))).toMatchObject({ ok: false });
    expect(parseQuoteSymbols(sp("AAPL&feed=iex"))).toMatchObject({ ok: false });
    expect(parseQuoteSymbols(sp("BTCUSDT"))).toMatchObject({ ok: false, error: expect.stringMatching(/navegador/) });
    const many = Array.from({ length: MAX_WATCHLIST + 1 }, (_, i) => `A${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`).join(",");
    expect(parseQuoteSymbols(sp(many))).toMatchObject({ ok: false, error: expect.stringMatching(/Demasiados/) });
  });
  it("one Alpaca request for all symbols: daily bars, SIP, split-adjusted, ending 16 minutes ago", () => {
    const now = Date.parse("2026-11-26T15:00:30Z");
    const url = new URL(alpacaQuotesUrl(["NVDA", "SLV"], now));
    expect(url.origin + url.pathname).toBe("https://data.alpaca.markets/v2/stocks/bars");
    expect(url.searchParams.get("symbols")).toBe("NVDA,SLV");
    expect(url.searchParams.get("timeframe")).toBe("1Day");
    expect(url.searchParams.get("feed")).toBe("sip");
    expect(url.searchParams.get("adjustment")).toBe("split");
    expect(url.searchParams.get("end")).toBe("2026-11-26T14:44:00Z");
    expect(url.searchParams.get("start")).toBe("2026-11-16");
  });
  it("the Binance ticker URL carries the symbols as a JSON array", () => {
    const u = new URL(binanceTickerUrl("https://api.binance.com", ["BTCUSDT", "ETHUSDT"]));
    expect(u.pathname).toBe("/api/v3/ticker/24hr");
    expect(JSON.parse(u.searchParams.get("symbols") as string)).toEqual(["BTCUSDT", "ETHUSDT"]);
    expect(u.searchParams.get("type")).toBe("MINI");
  });
});

describe("quotes: parsing recorded responses", () => {
  it("Alpaca: last close against the previous close, per symbol", () => {
    const { quotes, missing } = quotesFromAlpaca(fx("alpaca_multi_1day.json"), ["NVDA", "SLV", "ZZZZ"]);
    expect(missing).toEqual(["ZZZZ"]);
    const nvda = quotes.find((q) => q.symbol === "NVDA")!;
    const raw = fx<{ bars: Record<string, { c: number }[]> }>("alpaca_multi_1day.json").bars.NVDA as { c: number }[];
    const [prev, last] = [raw[raw.length - 2]!.c, raw[raw.length - 1]!.c];
    expect(nvda.last).toBe(last);
    expect(nvda.base).toBe(prev);
    expect(nvda.chg).toBeCloseTo(last - prev, 9);
    expect(nvda.chgPct).toBeCloseTo((last / prev - 1) * 100, 9);
    expect(nvda).toMatchObject({ source: "alpaca", basis: "1d" });
    expect(nvda.asOf).toBe(Date.parse("2026-11-25T00:00:00Z") / 1000);
  });
  it("Alpaca: a single bar has a price but no change; bad bars and shapes are ignored without throwing", () => {
    const one = { bars: { A: [{ t: "2026-11-25T05:00:00Z", c: 10 }], B: [{ t: "x", c: 1 }, { t: "2026-11-25T05:00:00Z", c: "n/a" }], C: null } };
    const { quotes, missing } = quotesFromAlpaca(one, ["A", "B", "C", "D"]);
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatchObject({ symbol: "A", last: 10, base: null, chg: null, chgPct: null });
    expect(missing).toEqual(["B", "C", "D"]);
    for (const bad of [null, undefined, 5, "x", [], {}, { bars: 3 }]) expect(quotesFromAlpaca(bad, ["A"])).toEqual({ quotes: [], missing: ["A"] });
  });
  it("Alpaca: a zero previous close gives no percentage instead of Infinity", () => {
    const { quotes } = quotesFromAlpaca({ bars: { A: [{ t: "2026-11-24T05:00:00Z", c: 0 }, { t: "2026-11-25T05:00:00Z", c: 5 }] } }, ["A"]);
    expect(quotes[0]?.chgPct).toBeNull();
    expect(quotes[0]?.chg).toBeNull();
  });
  it("Binance: last price against the rolling 24 h open", () => {
    const quotes = quotesFromBinance(fx("binance_ticker_24hr.json"));
    expect(quotes.map((q) => q.symbol)).toEqual(["BTCUSDT", "ETHUSDT"]);
    const btc = quotes[0]!;
    expect(btc.last).toBeGreaterThan(0);
    expect(btc.chgPct).toBeCloseTo((btc.last / (btc.base as number) - 1) * 100, 9);
    expect(btc).toMatchObject({ source: "binance", basis: "24h" });
  });
  it("Binance: malformed entries and answers are skipped (an error object is not a list)", () => {
    expect(quotesFromBinance({ code: -1121, msg: "Invalid symbol." })).toEqual([]);
    expect(quotesFromBinance(null)).toEqual([]);
    expect(quotesFromBinance([{ symbol: "BTCUSDT", lastPrice: "0", openPrice: "1", closeTime: 1 }, { symbol: 5 }, { symbol: "ETHUSDT", lastPrice: "10", openPrice: "x", closeTime: 5000 }])).toEqual([
      { symbol: "ETHUSDT", last: 10, base: null, chg: null, chgPct: null, asOf: 5, source: "binance", basis: "24h" },
    ]);
  });
});
