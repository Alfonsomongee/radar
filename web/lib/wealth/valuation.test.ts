import { describe, expect, it } from "vitest";
import { buy, ETH, EUR, FUND_A, INSTRUMENTS, STOCK, tx } from "./fixtures";
import { deriveLots } from "./lots";
import { D } from "./money";
import type { Account, PricePoint } from "./types";
import { latestPrices, valuate } from "./valuation";

const acct = (id: string, bucket: Account["bucket"]): Account => ({ id, entity: id, name: id, kind: "broker", currency: "EUR", bucket, status: "active", notes: null });
const pp = (instrument_id: string, date: string, price: string, currency: string): PricePoint => ({ instrument_id, date, price, currency, source: "test", is_stale: false });

describe("valuate", () => {
  it("values positions in EUR (USD prices divided by EURUSD), cash at par, with latent gain", () => {
    const txs = [
      tx("aportacion", "2026-01-01", { instrument_id: "eur", quantity: "1000" }),
      buy("2026-01-02", "st", "2", "150", "0", { account_id: "tr" }), // 2 shares for 150 EUR
      buy("2026-01-02", "fa", "10", "100", "0", { account_id: "mi" }),
    ];
    const { open } = deriveLots(txs, INSTRUMENTS, []);
    const prices = latestPrices([pp("st", "2026-01-10", "100", "USD"), pp("st", "2026-01-05", "90", "USD"), pp("fa", "2026-01-10", "11", "EUR")]);
    const v = valuate(txs, INSTRUMENTS, [acct("acc1", "vida"), acct("tr", "medio"), acct("mi", "largo")], open, prices, D("1.25"));
    const stock = v.positions.find((p) => p.instrument.id === STOCK.id)!;
    expect(stock.priceEur?.toFixed()).toBe("80"); // 100 USD / 1.25
    expect(stock.valueEur?.toFixed()).toBe("160");
    expect(stock.latentEur?.toFixed()).toBe("10"); // 160 - 150
    const fund = v.positions.find((p) => p.instrument.id === FUND_A.id)!;
    expect(fund.valueEur?.toFixed()).toBe("110");
    // cash: 1000 - 150 - 100 (the purchases were booked in their own accounts)
    expect(v.positions.find((p) => p.instrument.id === EUR.id)?.quantity.toFixed()).toBe("750");
    expect(v.totalEur.toFixed()).toBe("1020"); // 750 + 160 + 110
    expect(v.byBucket.get("largo")?.toFixed()).toBe("10"); // fund 110 minus the 100 EUR cash booked in that account
    expect(v.byKind.get("fondo")?.toFixed()).toBe("110");
  });

  it("reports instruments without a price instead of valuing them at zero", () => {
    const txs = [buy("2026-01-02", "eth", "1", "2000")];
    const { open } = deriveLots(txs, INSTRUMENTS, []);
    const v = valuate(txs, INSTRUMENTS, [acct("acc1", "medio")], open, latestPrices([]), D("1.1"));
    expect(v.unpriced.map((i) => i.id)).toEqual([ETH.id]);
    expect(v.positions.find((p) => p.instrument.id === "eth")?.valueEur).toBeNull();
  });

  it("does not convert a USD price when EURUSD is missing", () => {
    const txs = [buy("2026-01-02", "st", "1", "80")];
    const { open } = deriveLots(txs, INSTRUMENTS, []);
    const v = valuate(txs, INSTRUMENTS, [acct("acc1", "medio")], open, latestPrices([pp("st", "2026-01-10", "100", "USD")]), null);
    expect(v.unpriced.map((i) => i.id)).toEqual(["st"]);
  });
});
