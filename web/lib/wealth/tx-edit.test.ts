import { describe, expect, it } from "vitest";
import { buildPatch, EditError, type EditForm } from "./tx-edit";
import type { Tx } from "./types";

const tx: Tx = {
  id: "t1", account_id: "a", type: "compra", occurred_at: "2026-03-10T14:30:00+00:00", occurred_tz: "Europe/Madrid",
  instrument_id: "nvda", quantity: "5", price: "120.5", price_ccy: "USD", counter_instrument_id: "usd", counter_quantity: "-602.5",
  fee: "1", fee_instrument_id: null, withholding_eur: "0", fx_eur: null, value_eur: null, value_source: null, source: "manual",
  source_id: "x", status: "ok", review_reason: null, adjust_reason: null, notes: null, created_at: "2026-03-10T14:31:00Z",
};
const form: EditForm = { date: "2026-03-10", quantity: "5", price: "120.5", counter: "602.5", fee: "1", notes: "", reason: "corrijo el precio" };

describe("buildPatch", () => {
  it("returns only the changed fields, keeping signs", () => {
    expect(buildPatch(tx, { ...form, price: "121", counter: "605" })).toEqual({ price: "121", counter_quantity: "-605" });
  });
  it("accepts comma decimals and keeps the time of day when the date changes", () => {
    expect(buildPatch(tx, { ...form, date: "2026-03-11", fee: "1,5" })).toEqual({ occurred_at: "2026-03-11T14:30:00+00:00", fee: "1.5" });
  });
  it("keeps the negative sign of an outgoing movement", () => {
    expect(buildPatch({ ...tx, type: "venta", quantity: "-2", counter_quantity: "250" }, { ...form, quantity: "3", counter: "250" })).toEqual({ quantity: "-3" });
  });
  it("can clear the price and set notes", () => {
    expect(buildPatch(tx, { ...form, price: "", notes: "  orden parcial " })).toEqual({ price: null, notes: "orden parcial" });
  });
  it("rejects bad input", () => {
    expect(() => buildPatch(tx, { ...form, reason: "x" })).toThrow(EditError);
    expect(() => buildPatch(tx, form)).toThrow("No has cambiado nada");
    expect(() => buildPatch(tx, { ...form, quantity: "-1" })).toThrow("positivo");
    expect(() => buildPatch(tx, { ...form, quantity: "abc" })).toThrow("no es un número");
    expect(() => buildPatch(tx, { ...form, quantity: "0" })).toThrow("no puede ser 0");
    expect(() => buildPatch(tx, { ...form, date: "10/03/2026" })).toThrow("Fecha");
    expect(() => buildPatch(tx, { ...form, counter: "" })).toThrow("contrapartida");
  });
});
