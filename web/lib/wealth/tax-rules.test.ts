import { describe, expect, it } from "vitest";
import { at, buy, ETF, FUND_A, INSTRUMENTS, STOCK, tx } from "./fixtures";
import { deriveLots } from "./lots";
import { build, MovementError } from "./movements";
import { isSwitchable, switchKindError, washSaleRule, washSaleWindow } from "./tax-rules";

describe("fund switch is only for funds (art. 94 LIRPF)", () => {
  it("allows only kind = fondo", () => {
    expect(isSwitchable("fondo")).toBe(true);
    for (const k of ["etf", "accion", "cripto", "efectivo"] as const) expect(isSwitchable(k)).toBe(false);
  });

  it("an ETF — even a UCITS one — is not switchable", () => {
    expect(switchKindError(FUND_A, ETF)).toMatch(/ETF.*no es traspasable/);
    expect(switchKindError(ETF, FUND_A)).toMatch(/ETF/);
    expect(switchKindError(FUND_A, STOCK)).toMatch(/no es un fondo/);
    expect(switchKindError(FUND_A, FUND_A)).toBeNull();
  });

  it("the quick-entry form rejects a switch to/from an ETF", () => {
    const ctx = { instruments: INSTRUMENTS, existing: [buy("2026-01-01", "fa", "10", "100")], today: "2026-11-13", newId: () => "x", user: "me" };
    const f = { account_id: "acc1", date: "2026-11-05", from_instrument_id: "fa", to_instrument_id: "etf", units_out: "5", units_in: "5" };
    expect(() => build("traspaso_fondos", f, ctx)).toThrow(MovementError);
    expect(() => build("traspaso_fondos", { ...f, from_instrument_id: "etf", to_instrument_id: "fa" }, ctx)).toThrow(/ETF/);
  });

  it("the engine never grants tax deferral to a non-fund switch recorded by other means", () => {
    // An imported/legacy row: traspaso_salida of an ETF. Lots wait in transit, no destination lot, an incident.
    const txs = [
      buy("2026-01-01", "etf", "10", "100"),
      tx("traspaso_salida", "2026-02-01", { id: "out", instrument_id: "etf", quantity: "-10" }),
    ];
    const r = deriveLots(txs, INSTRUMENTS, []);
    expect(r.issues.some((i) => i.code === "traspaso_no_fondo")).toBe(true);
    expect(r.disposals).toHaveLength(0);
    expect(at(r.inTransit, 0).costEur.toFixed()).toBe("100");
    expect(r.open).toHaveLength(0);
  });
});

describe("loss anti-churning window by asset class (art. 33.5.f LIRPF)", () => {
  it("shares and ETFs: 2 months; funds: 1 year; crypto: separate orientative notice", () => {
    expect(washSaleRule("accion")?.window).toEqual({ unit: "months", amount: 2 });
    expect(washSaleRule("etf")?.window).toEqual({ unit: "months", amount: 2 });
    expect(washSaleRule("fondo")?.window).toEqual({ unit: "years", amount: 1 });
    expect(washSaleRule("accion")?.advisoryOnly).toBe(false);
    expect(washSaleRule("fondo")?.advisoryOnly).toBe(false);
    expect(washSaleRule("cripto")?.advisoryOnly).toBe(true);
    expect(washSaleRule("efectivo")).toBeNull();
  });

  it("computes the inclusive window around the sale, clamping month ends", () => {
    expect(washSaleWindow("accion", "2026-03-31")).toEqual({ from: "2026-01-31", to: "2026-05-31", advisoryOnly: false });
    expect(washSaleWindow("etf", "2026-04-30")).toEqual({ from: "2026-02-28", to: "2026-06-30", advisoryOnly: false });
    expect(washSaleWindow("fondo", "2026-11-13")).toEqual({ from: "2025-11-13", to: "2027-11-13", advisoryOnly: false });
    expect(washSaleWindow("fondo", "2028-02-29")).toEqual({ from: "2027-02-28", to: "2029-02-28", advisoryOnly: false });
    expect(washSaleWindow("efectivo", "2026-01-01")).toBeNull();
  });
});
