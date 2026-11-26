import { describe, expect, it } from "vitest";
import { ETF, EUR, FUND_A, INSTRUMENTS, STOCK } from "./fixtures";
import { isAuxiliary, newShare, optionLabel, resolveQuery, searchOptions } from "./instrument-search";

const UNIVERSE = [
  { symbol: "AAPL", name: "Apple Inc." },
  { symbol: "STK", name: "Stock" },
  { symbol: "BRK.B", name: "Berkshire Hathaway" },
];

describe("search list", () => {
  it("lists the catalog first and the S&P 500 symbols that are not yet held, without cash or duplicates", () => {
    const opts = searchOptions(INSTRUMENTS, UNIVERSE);
    expect(opts).toContain("STK · Stock");
    expect(opts).toContain("AAPL · Apple Inc.");
    expect(opts.filter((o) => o.startsWith("STK"))).toHaveLength(1);
    expect(opts.some((o) => o.startsWith("EUR"))).toBe(false);
    expect(opts.indexOf("STK · Stock")).toBeLessThan(opts.indexOf("AAPL · Apple Inc."));
  });

  it("labels a fund by its ISIN", () => {
    expect(optionLabel(FUND_A)).toBe("IE0000000001 · Fondo A");
  });
});

describe("resolveQuery", () => {
  it("finds a held instrument by option text, ticker, ISIN or exact name", () => {
    for (const q of ["STK · Stock", "stk", "US0000000001", "Stock"]) {
      const r = resolveQuery(q, INSTRUMENTS, UNIVERSE);
      expect(r.kind === "held" && r.instrument.id).toBe(STOCK.id);
    }
    const f = resolveQuery("IE0000000001 · Fondo A", INSTRUMENTS, UNIVERSE);
    expect(f.kind === "held" && f.instrument.id).toBe(FUND_A.id);
    const e = resolveQuery("ETFX", INSTRUMENTS, UNIVERSE);
    expect(e.kind === "held" && e.instrument.id).toBe(ETF.id);
  });

  it("proposes a new share for an S&P 500 symbol that is not in the catalog", () => {
    expect(resolveQuery("AAPL · Apple Inc.", INSTRUMENTS, UNIVERSE)).toEqual({ kind: "new", symbol: "AAPL", name: "Apple Inc." });
    expect(resolveQuery("aapl", INSTRUMENTS, UNIVERSE)).toEqual({ kind: "new", symbol: "AAPL", name: "Apple Inc." });
    expect(resolveQuery("BRK.B", INSTRUMENTS, UNIVERSE)).toEqual({ kind: "new", symbol: "BRK.B", name: "Berkshire Hathaway" });
  });

  it("never offers cash and rejects the unknown or empty", () => {
    expect(resolveQuery("EUR", INSTRUMENTS, UNIVERSE).kind).toBe("error");
    expect(resolveQuery("ZZZZ", INSTRUMENTS, UNIVERSE).kind).toBe("error");
    expect(resolveQuery("  ", INSTRUMENTS, UNIVERSE).kind).toBe("error");
  });
});

describe("newShare", () => {
  it("is a USD share priced by Alpaca with its own symbol, LIBRE profile and no ISIN", () => {
    const s = newShare("x1", { symbol: "AAPL", name: "Apple Inc." });
    expect([s.kind, s.currency, s.price_source, s.price_symbol, s.analyzer_profile, s.isin, s.sp500]).toEqual(["accion", "USD", "alpaca", "AAPL", "libre", null, true]);
  });
});

describe("isAuxiliary", () => {
  it("hides the priced pseudo-instruments (EURUSD, VIX, SPY) but not EUR cash nor real assets", () => {
    for (const t of ["EURUSD", "VIX", "SPY"]) expect(isAuxiliary({ kind: "efectivo", ticker: t })).toBe(true);
    expect(isAuxiliary(EUR)).toBe(false);
    expect(isAuxiliary(STOCK)).toBe(false);
  });
});
