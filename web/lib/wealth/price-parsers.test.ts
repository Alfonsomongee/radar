import { describe, expect, it } from "vitest";
import { coingeckoHistoryLimited, parseAlpacaBars, parseCoingeckoChart, parseCoingeckoSimple, parseEcbCsv, parseYahooChart } from "./price-parsers";

describe("parseYahooChart", () => {
  it("returns UTC dates and skips null closes", () => {
    const j = { chart: { result: [{ meta: { currency: "EUR" }, timestamp: [1700000000, 1700086400, 1700172800], indicators: { quote: [{ close: [10.5, null, 11.25] }] } }] } };
    expect(parseYahooChart(j)).toEqual({ prices: [{ date: "2023-11-14", price: "10.5" }, { date: "2023-11-16", price: "11.25" }], currency: "EUR" });
  });
  it("keeps open/high/low/volume when the source gives them, and only then", () => {
    const j = { chart: { result: [{ meta: { currency: "EUR" }, timestamp: [1700000000, 1700086400], indicators: { quote: [{ open: [10, 11], high: [12, null], low: [9, 10], close: [11, 11.5], volume: [500, 0] }] } }] } };
    const p = parseYahooChart(j).prices;
    expect(p[0]).toEqual({ date: "2023-11-14", price: "11", open: "10", high: "12", low: "9", volume: "500" });
    expect(p[1]).toEqual({ date: "2023-11-15", price: "11.5", volume: "0" }); // high is null: no OHLC for that day
  });
  it("is empty on an error payload", () => {
    expect(parseYahooChart({ chart: { result: null, error: { code: "Not Found" } } }).prices).toEqual([]);
    expect(parseYahooChart(undefined).prices).toEqual([]);
  });
});

describe("CoinGecko", () => {
  it("parses simple prices and ignores unknown shapes", () => {
    expect(parseCoingeckoSimple({ bitcoin: { eur: 62002 }, solana: {}, x: { eur: -1 } })).toEqual({ bitcoin: "62002" });
  });
  it("keeps the last price of each UTC day", () => {
    const j = { prices: [[1700000000000, 10], [1700003600000, 11], [1700090000000, 12]] };
    expect(parseCoingeckoChart(j)).toEqual([{ date: "2023-11-14", price: "11" }, { date: "2023-11-15", price: "12" }]);
  });
  it("detects the 365-day public history limit", () => {
    expect(coingeckoHistoryLimited({ error: { status: { error_code: 10012 } } })).toBe(true);
    expect(coingeckoHistoryLimited({ prices: [] })).toBe(false);
  });
});

describe("Alpaca and ECB", () => {
  it("parses daily bars per symbol", () => {
    expect(parseAlpacaBars({ bars: { NVDA: [{ t: "2026-11-06T05:00:00Z", c: 186.64 }, { t: "2026-11-09T05:00:00Z", c: 0 }] } })).toEqual({ NVDA: [{ date: "2026-11-06", price: "186.64" }] });
  });
  it("parses the ECB csv by column name", () => {
    const csv = "KEY,FREQ,TIME_PERIOD,OBS_VALUE\nEXR.D.USD,D,2026-11-11,1.1051\nEXR.D.USD,D,2026-11-12,1.1063\n";
    expect(parseEcbCsv(csv)).toEqual([{ date: "2026-11-11", price: "1.1051" }, { date: "2026-11-12", price: "1.1063" }]);
    expect(parseEcbCsv("garbage")).toEqual([]);
  });
});

describe("parseAlpacaBars OHLCV", () => {
  it("carries open/high/low/volume per symbol", () => {
    const j = { bars: { NVDA: [{ t: "2026-11-10T05:00:00Z", o: 1, h: 3, l: 0.5, c: 2, v: 1000 }] } };
    expect(parseAlpacaBars(j).NVDA).toEqual([{ date: "2026-11-10", price: "2", open: "1", high: "3", low: "0.5", volume: "1000" }]);
  });
});
