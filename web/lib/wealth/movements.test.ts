import { describe, expect, it } from "vitest";
import { at, buy, INSTRUMENTS, tx } from "./fixtures";
import { amount, build, type Ctx, MovementError } from "./movements";
import type { Tx } from "./types";

let n = 0;
const ctx = (existing: Tx[] = []): Ctx => ({ instruments: INSTRUMENTS, existing, today: "2026-11-13", newId: () => `id${++n}`, user: "me" });

describe("amount", () => {
  it("accepts comma decimals and rejects junk, negatives and zero", () => {
    expect(amount("12,5", "x").toFixed()).toBe("12.5");
    expect(() => amount("1.234,56", "x")).toThrow(MovementError);
    expect(() => amount("abc", "x")).toThrow(MovementError);
    expect(() => amount("-1", "x")).toThrow(MovementError);
    expect(() => amount("0", "x")).toThrow(MovementError);
    expect(amount("0", "x", { allowZero: true }).toFixed()).toBe("0");
    expect(amount("-3", "x", { negative: true }).toFixed()).toBe("-3");
  });
});

describe("build: purchase with new money", () => {
  it("adds an aportacion of amount + fee before the purchase when asked, and nothing otherwise", () => {
    const f = { account_id: "bv", date: "2026-11-10", instrument_id: "st", quantity: "2", total: "300", fee: "1" };
    expect(build("compra", f, ctx()).txs.map((t) => t.type)).toEqual(["compra"]);
    const b = build("compra", { ...f, fund_cash: "on" }, ctx());
    expect(b.txs.map((t) => t.type)).toEqual(["aportacion", "compra"]);
    expect([at(b.txs, 0).instrument_id, at(b.txs, 0).quantity]).toEqual(["eur", "301"]);
  });
});

describe("build", () => {
  it("nomina is a positive EUR flow", () => {
    const b = build("nomina", { account_id: "bank", date: "2026-11-01", amount: "1500,25" }, ctx());
    const t = at(b.txs, 0);
    expect([t.type, t.instrument_id, t.quantity]).toEqual(["nomina_entrada", "eur", "1500.25"]);
    expect(t.source).toBe("manual");
  });

  it("a fund contribution is an aportacion plus a purchase with the cash on the counter leg", () => {
    const b = build("aportacion_fondo", { account_id: "bf", date: "2026-11-03", instrument_id: "fa", amount: "390", units: "30" }, ctx());
    expect(b.txs.map((t) => t.type)).toEqual(["aportacion", "compra"]);
    expect(at(b.txs, 1)).toMatchObject({ instrument_id: "fa", quantity: "30", counter_quantity: "-390", price: "13" });
  });

  it("a sale puts the fee on top and rejects selling what the account does not hold", () => {
    const own = [buy("2026-01-01", "st", "5", "400", "0", { account_id: "bv" })];
    const ok = build("venta", { account_id: "bv", date: "2026-11-05", instrument_id: "st", quantity: "2", total: "170", fee: "1" }, ctx(own));
    expect(at(ok.txs, 0)).toMatchObject({ type: "venta", quantity: "-2", counter_quantity: "170", fee: "1", fee_instrument_id: "eur" });
    expect(() => build("venta", { account_id: "bv", date: "2026-11-05", instrument_id: "st", quantity: "9", total: "700" }, ctx(own))).toThrow(/Saldo insuficiente/);
  });

  it("a fund switch creates both legs and a confirmed fund_switch link", () => {
    const own = [buy("2026-01-01", "fa", "9", "100", "0", { account_id: "bf" })];
    const b = build("traspaso_fondos", { account_id: "bf", date: "2026-11-05", from_instrument_id: "fa", to_instrument_id: "fb", units_out: "8,78", units_in: "0,24" }, ctx(own));
    expect(b.txs.map((t) => [t.type, t.quantity])).toEqual([["traspaso_salida", "-8.78"], ["traspaso_entrada", "0.24"]]);
    expect(b.links).toEqual([{ kind: "fund_switch", out_tx: at(b.txs, 0).id, in_tx: at(b.txs, 1).id, quantity_out: "8.78", quantity_in: "0.24", status: "confirmed", matched_by: "manual" }]);
    expect(() => build("traspaso_fondos", { account_id: "mi", date: "2026-11-05", from_instrument_id: "fa", to_instrument_id: "fa", units_out: "1", units_in: "1" }, ctx(own))).toThrow(MovementError);
  });

  it("a crypto send creates envio + recepcion; the difference is the network fee", () => {
    const own = [tx("compra", "2026-01-01", { instrument_id: "btc", quantity: "0.05", account_id: "cex", counter_instrument_id: "eur", counter_quantity: "-2000" })];
    const b = build("envio_cripto", { account_id: "cex", to_account_id: "wallet", date: "2026-11-05", instrument_id: "btc", quantity: "0.05", quantity_received: "0.0499" }, ctx(own));
    expect(b.txs.map((t) => [t.type, t.account_id, t.quantity])).toEqual([["envio", "cex", "-0.05"], ["recepcion", "wallet", "0.0499"]]);
    expect(at(b.links, 0)).toMatchObject({ kind: "own_transfer", quantity_out: "0.05", quantity_in: "0.0499" });
    expect(() => build("envio_cripto", { account_id: "cex", to_account_id: "wallet", date: "2026-11-05", instrument_id: "btc", quantity: "0.01", quantity_received: "0.02" }, ctx(own))).toThrow(/comisión de red/);
  });

  it("an adjustment needs a reason, is flagged for review and may be negative", () => {
    expect(() => build("ajuste", { account_id: "x", date: "2026-11-05", instrument_id: "fa", quantity: "3" }, ctx())).toThrow(/motivo/);
    const b = build("ajuste", { account_id: "x", date: "2026-11-05", instrument_id: "fa", quantity: "-3", reason: "origen pendiente", value_eur: "100,25" }, ctx());
    expect(at(b.txs, 0)).toMatchObject({ type: "ajuste", quantity: "-3", status: "revisar", adjust_reason: "origen pendiente", value_eur: "100.25" });
  });

  it("rejects future dates and flags a duplicate (same account, asset, quantity and day)", () => {
    expect(() => build("nomina", { account_id: "b", date: "2026-12-01", amount: "1" }, ctx())).toThrow(/futura/);
    const prev = tx("nomina_entrada", "2026-11-01", { instrument_id: "eur", quantity: "1500", account_id: "bank" });
    const b = build("nomina", { account_id: "bank", date: "2026-11-01", amount: "1500" }, ctx([prev]));
    expect(b.duplicateOf).toBe(prev.id);
    expect(build("nomina", { account_id: "bank", date: "2026-11-02", amount: "1500" }, ctx([prev])).duplicateOf).toBeNull();
  });
});
