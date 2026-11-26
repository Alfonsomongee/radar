import { describe, expect, it } from "vitest";
import { at, buy, INSTRUMENTS, sell, tx } from "./fixtures";
import { deriveLots } from "./lots";
import type { TransferLink } from "./types";

const lots = (txs: ReturnType<typeof tx>[], links: TransferLink[] = []) => deriveLots(txs, INSTRUMENTS, links);
const fx = (n: { toFixed: (dp?: number) => string }, dp = 4) => n.toFixed(dp);

describe("FIFO", () => {
  it("consumes the oldest lots first and allocates proceeds pro rata", () => {
    // 10 @100 EUR (day1), 10 @200 EUR (day2), sell 15 for 450 with 5 fee => proceeds 445
    const r = lots([buy("2026-01-01", "fa", "10", "100"), buy("2026-01-02", "fa", "10", "200"), sell("2026-01-03", "fa", "15", "450", "5")]);
    expect(r.disposals).toHaveLength(2);
    const d1 = at(r.disposals, 0);
    const d2 = at(r.disposals, 1);
    expect(fx(d1.qty)).toBe("10.0000");
    expect(fx(d1.costEur)).toBe("100.0000");
    expect(fx(d1.proceedsEur)).toBe("296.6667"); // 445 * 10/15
    expect(fx(d2.costEur)).toBe("100.0000"); // 5 of 10 units of the second lot
    expect(fx(d2.proceedsEur)).toBe("148.3333");
    expect(fx(d1.gainEur.plus(d2.gainEur))).toBe("245.0000"); // 445 - 200
    expect(r.open).toHaveLength(1);
    expect(fx(at(r.open, 0).qty)).toBe("5.0000");
    expect(fx(at(r.open, 0).costEur)).toBe("100.0000");
  });

  it("the purchase fee goes into the cost", () => {
    const r = lots([buy("2026-01-01", "st", "2", "100", "1")]);
    expect(fx(at(r.open, 0).costEur)).toBe("101.0000");
  });

  it("flags a sale without lots and takes the cost as zero", () => {
    const r = lots([sell("2026-01-03", "fa", "3", "30")]);
    expect(r.issues.map((i) => i.code)).toContain("sin_lote");
    expect(fx(at(r.disposals, 0).gainEur)).toBe("30.0000");
  });

  it("uses one pool per instrument across accounts (global crypto FIFO, own transfer is neutral)", () => {
    const r = lots([
      tx("compra", "2026-01-01", { instrument_id: "btc", quantity: "0.1", account_id: "cex", counter_instrument_id: "eur", counter_quantity: "-3000" }),
      tx("envio", "2026-02-01", { id: "o", instrument_id: "btc", quantity: "-0.1", account_id: "cex" }),
      tx("recepcion", "2026-02-01", { id: "i", instrument_id: "btc", quantity: "0.0999", account_id: "wallet" }),
      tx("venta", "2026-03-01", { instrument_id: "btc", quantity: "-0.05", account_id: "wallet", counter_instrument_id: "eur", counter_quantity: "2500" }),
    ], [{ id: "l", kind: "own_transfer", out_tx: "o", in_tx: "i", quantity_out: "0.1", quantity_in: "0.0999", status: "confirmed" }]);
    expect(r.disposals).toHaveLength(1);
    expect(fx(at(r.disposals, 0).costEur)).toBe("1500.0000"); // half of the 3000 lot
    expect(fx(at(r.disposals, 0).gainEur)).toBe("1000.0000");
    expect(r.issues.filter((i) => i.code === "recepcion_sin_origen")).toHaveLength(0);
  });

  it("flags a transfer out with no counterpart", () => {
    const r = lots([buy("2026-01-01", "btc", "0.1", "3000"), tx("envio", "2026-02-01", { instrument_id: "btc", quantity: "-0.1" })]);
    expect(r.issues.map((i) => i.code)).toContain("envio_sin_pareja");
  });
});

describe("crypto swaps and income", () => {
  it("a swap disposes of the leaving leg and acquires the arriving one at the EUR value", () => {
    const r = lots([
      buy("2026-01-01", "eth", "1", "2000"),
      tx("permuta", "2026-02-01", { instrument_id: "eth", quantity: "-1", counter_instrument_id: "usdt", counter_quantity: "2500", value_eur: "2400", value_source: "coingecko:ethereum:2026-02-01" }),
    ]);
    expect(fx(at(r.disposals, 0).proceedsEur)).toBe("2400.0000");
    expect(fx(at(r.disposals, 0).gainEur)).toBe("400.0000");
    const usdt = r.open.find((l) => l.instrumentId === "usdt");
    expect(fx(usdt!.costEur)).toBe("2400.0000");
    expect(fx(usdt!.qty)).toBe("2500.0000");
  });

  it("a later sale of the stablecoin is a transmission with its own gain", () => {
    const r = lots([
      tx("permuta", "2026-02-01", { instrument_id: "usdt", quantity: "1000", counter_instrument_id: "eth", counter_quantity: "-0.5", value_eur: "930" }),
      sell("2026-03-01", "usdt", "1000", "940"),
    ]);
    const d = r.disposals.find((x) => x.instrumentId === "usdt");
    expect(fx(d!.gainEur)).toBe("10.0000");
  });

  it("an airdrop creates a lot at its EUR value and an income to classify", () => {
    const r = lots([tx("airdrop", "2026-02-01", { instrument_id: "eth", quantity: "2", value_eur: "50" })]);
    expect(fx(at(r.open, 0).costEur)).toBe("50.0000");
    expect(at(r.incomes, 0)).toMatchObject({ type: "airdrop", needsClassification: true });
    expect(fx(at(r.incomes, 0).grossEur)).toBe("50.0000");
  });

  it("an airdrop without a value is flagged and costs zero", () => {
    const r = lots([tx("airdrop", "2026-02-01", { instrument_id: "eth", quantity: "2" })]);
    expect(r.issues.map((i) => i.code)).toContain("sin_valor");
    expect(fx(at(r.open, 0).costEur)).toBe("0.0000");
  });
});

describe("cash income", () => {
  it("interest keeps gross, withholding and net apart", () => {
    const r = lots([tx("interes", "2026-02-28", { instrument_id: "eur", quantity: "1.62", withholding_eur: "0.38" })]);
    expect(fx(at(r.incomes, 0).grossEur, 2)).toBe("2.00");
    expect(fx(at(r.incomes, 0).netEur, 2)).toBe("1.62");
  });
});

describe("fund switches", () => {
  const base = () => [
    buy("2026-09-21", "fa", "4.41", "55"),
    buy("2026-11-03", "fa", "4.37", "55"),
    tx("traspaso_salida", "2026-11-05", { id: "out", instrument_id: "fa", quantity: "-8.78" }),
    tx("traspaso_entrada", "2026-11-09", { id: "in", instrument_id: "fb", quantity: "0.24", value_eur: "106.56" }),
  ];

  it("a confirmed switch carries cost and dates to the destination and never disposes", () => {
    const r = lots(base(), [{ id: "l", kind: "fund_switch", out_tx: "out", in_tx: "in", quantity_out: "8.78", quantity_in: "0.24", status: "confirmed" }]);
    expect(r.disposals).toHaveLength(0);
    const dest = r.open.filter((l) => l.instrumentId === "fb").sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt));
    expect(dest.map((l) => l.acquiredAt.slice(0, 10))).toEqual(["2026-09-21", "2026-11-03"]);
    expect(fx(at(dest, 0).costEur)).toBe("55.0000");
    expect(fx(at(dest, 0).qty.plus(at(dest, 1).qty))).toBe("0.2400");
    expect(fx(at(dest, 0).qty, 6)).toBe("0.120547"); // 0.24 * 4.41 / 8.78
    expect(r.open.some((l) => l.instrumentId === "fa")).toBe(false);
    expect(r.inTransit).toHaveLength(0);
  });

  it("a proposed switch leaves the cost in transit, without tax effect", () => {
    const r = lots(base(), [{ id: "l", kind: "fund_switch", out_tx: "out", in_tx: "in", quantity_out: "8.78", quantity_in: "0.24", status: "proposed" }]);
    expect(r.disposals).toHaveLength(0);
    expect(fx(r.inTransit.reduce((s, l) => s.plus(l.costEur), at(r.inTransit, 0).costEur.minus(at(r.inTransit, 0).costEur)), 2)).toBe("110.00");
    expect(r.issues.map((i) => i.code)).toContain("traspaso_pendiente");
    // the destination purchase keeps its own value (106.56) and date, flagged for review until confirmed
    const dest = r.open.filter((l) => l.instrumentId === "fb");
    expect(dest).toHaveLength(1);
    expect(fx(at(dest, 0).costEur, 2)).toBe("106.56");
    expect(at(dest, 0).review).toBe(true);
  });
});

describe("adjustments", () => {
  it("a negative adjustment consumes lots without creating a gain", () => {
    const r = lots([buy("2026-01-01", "fa", "10", "100"), tx("ajuste", "2026-02-01", { instrument_id: "fa", quantity: "-2", adjust_reason: "saldo real" })]);
    expect(fx(at(r.disposals, 0).gainEur)).toBe("0.0000");
    expect(fx(at(r.open, 0).costEur)).toBe("80.0000");
    expect(r.issues.map((i) => i.code)).toContain("ajuste");
  });
});
