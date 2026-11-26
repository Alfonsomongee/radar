import { describe, expect, it } from "vitest";
import { buy, INSTRUMENTS, sell, tx } from "./fixtures";
import { balances, closeDates, externalFlowsEur, holdings } from "./ledger";
import { str } from "./money";

describe("balances", () => {
  it("derives instrument and cash balances; the fee is charged on top of the counter leg", () => {
    // 2 units of A for 100 EUR + 2 EUR fee => cash -102
    const txs = [tx("aportacion", "2026-01-02", { instrument_id: "eur", quantity: "500" }), buy("2026-01-03", "fa", "2", "100", "2")];
    const b = Object.fromEntries(balances(txs).map((x) => [x.instrument_id, str(x.quantity)]));
    expect(b).toEqual({ eur: "398", fa: "2" });
  });

  it("keeps 18 decimals without floating-point error", () => {
    const txs = [
      tx("compra", "2026-01-02", { instrument_id: "eth", quantity: "0.100000000000000001", counter_instrument_id: "eur", counter_quantity: "-300" }),
      tx("compra", "2026-01-03", { instrument_id: "eth", quantity: "0.200000000000000002", counter_instrument_id: "eur", counter_quantity: "-600" }),
    ];
    expect(str(holdings(txs).get("eth")!)).toBe("0.300000000000000003");
  });

  it("honours the as-of date and drops dust balances", () => {
    const txs = [buy("2026-01-03", "fa", "1", "10"), tx("venta", "2026-01-10", { instrument_id: "fa", quantity: "-1", counter_instrument_id: "eur", counter_quantity: "12" })];
    expect(holdings(txs, "2026-01-05T00:00:00Z").get("fa")?.toFixed()).toBe("1");
    expect(holdings(txs).has("fa")).toBe(false);
    expect(INSTRUMENTS.length).toBeGreaterThan(0);
  });

  it("an own transfer moves quantity between accounts and loses only the network fee", () => {
    const out = tx("envio", "2026-02-01", { instrument_id: "btc", quantity: "-0.05", account_id: "cex", id: "o" });
    const inn = tx("recepcion", "2026-02-01", { instrument_id: "btc", quantity: "0.0499", account_id: "wallet", id: "i" });
    const total = holdings([tx("compra", "2026-01-01", { instrument_id: "btc", quantity: "0.05", account_id: "cex", counter_instrument_id: "eur", counter_quantity: "-2000" }), out, inn]);
    expect(total.get("btc")?.toFixed()).toBe("0.0499");
  });
});

describe("externalFlowsEur", () => {
  it("counts aportacion, nomina and retirada only", () => {
    const txs = [
      tx("aportacion", "2026-01-02", { instrument_id: "eur", quantity: "1000" }),
      tx("nomina_entrada", "2026-01-28", { instrument_id: "eur", quantity: "1500" }),
      tx("retirada", "2026-02-02", { instrument_id: "eur", quantity: "-200" }),
      buy("2026-01-03", "fa", "1", "10"),
    ];
    expect(externalFlowsEur(txs).map((f) => f.eur.toFixed())).toEqual(["1000", "1500", "-200"]);
  });
});

describe("closeDates", () => {
  it("gives the date a position reached zero, only while it stays closed", () => {
    const txs = [buy("2026-01-01", "st", "3", "300"), sell("2026-02-01", "st", "1", "110"), sell("2026-03-01", "st", "2", "240"), buy("2026-01-05", "fa", "1", "10")];
    expect([...closeDates(txs)]).toEqual([["st", "2026-03-01"]]); // the fund is still held; the share is closed
  });
  it("a position bought again after closing is open: no close date", () => {
    const txs = [buy("2026-01-01", "st", "1", "100"), sell("2026-02-01", "st", "1", "110"), buy("2026-03-01", "st", "1", "120")];
    expect(closeDates(txs).has("st")).toBe(false);
  });
  it("a position that was never held has none", () => {
    expect(closeDates([tx("aportacion", "2026-01-02", { instrument_id: "eur", quantity: "100" })]).has("st")).toBe(false);
  });
});
