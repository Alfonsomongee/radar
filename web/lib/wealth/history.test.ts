import { describe, expect, it } from "vitest";
import { at, buy, EUR, INSTRUMENTS, tx } from "./fixtures";
import { buildHistory, MAX_STALE_DAYS, type PriceSeries, type SnapshotRow, weeklyDates } from "./history";
import { D } from "./money";
import type { Account, Instrument } from "./types";

const ACC: Account[] = [
  { id: "acc1", entity: "Test", name: "Fondos", kind: "broker", currency: "EUR", bucket: "largo", status: "active", notes: null },
  { id: "acc2", entity: "Test", name: "Banco", kind: "banco", currency: "EUR", bucket: "vida", status: "active", notes: null },
];
const ECB: Instrument = { ...EUR, id: "ecb", ticker: "EURUSD", currency: "USD", price_symbol: "ECB:EURUSD" };
const INS = [...INSTRUMENTS, ECB];
const px = (pairs: [string, string][], currency = "EUR") => pairs.map(([date, price]) => ({ date, price: D(price), currency }));
const total = (rows: SnapshotRow[], date: string) => at(rows.filter((r) => r.scope === "total" && r.date === date), 0);

describe("weeklyDates", () => {
  it("Fridays from the week of the first movement plus the last day", () => {
    expect(weeklyDates("2026-01-02", "2026-01-16")).toEqual(["2026-01-02", "2026-01-09", "2026-01-16"]);
    expect(weeklyDates("2026-01-05", "2026-01-14")).toEqual(["2026-01-09", "2026-01-14"]);
    expect(weeklyDates("2026-01-10", "2026-01-10")).toEqual(["2026-01-10"]);
  });
});

describe("buildHistory", () => {
  const txs = [
    tx("aportacion", "2026-01-02", { instrument_id: "eur", quantity: "1000" }),
    buy("2026-01-05", "fa", "10", "500"),
    tx("retirada", "2026-01-14", { instrument_id: "eur", quantity: "-100" }),
  ];
  const series: PriceSeries = new Map([["fa", px([["2026-01-05", "50"], ["2026-01-12", "55"]])]]);

  it("values the holdings on every date and tracks the cumulative net contributions", () => {
    const h = buildHistory(txs, INS, ACC, series, "2026-01-16");
    expect(h.dates).toEqual(["2026-01-02", "2026-01-09", "2026-01-16"]);
    const d1 = total(h.rows, "2026-01-02");
    expect([d1.value_eur, d1.invested_eur, d1.net_flow_eur]).toEqual(["1000", "1000", "1000"]);
    const d2 = total(h.rows, "2026-01-09"); // 500 cash + 10 x 50
    expect([d2.value_eur, d2.invested_eur, d2.net_flow_eur]).toEqual(["1000", "1000", "0"]);
    const d3 = total(h.rows, "2026-01-16"); // 400 cash + 10 x 55; 100 withdrawn
    expect([d3.value_eur, d3.invested_eur, d3.net_flow_eur]).toEqual(["950", "900", "-100"]);
    expect(h.gaps).toEqual([]);
  });

  it("is idempotent: rebuilding gives exactly the same rows", () => {
    expect(buildHistory(txs, INS, ACC, series, "2026-01-16").rows).toEqual(buildHistory([...txs].reverse(), INS, ACC, series, "2026-01-16").rows);
  });

  it("splits by scope and the scopes add up to the total", () => {
    const rows = buildHistory(txs, INS, ACC, series, "2026-01-16").rows.filter((r) => r.date === "2026-01-16");
    const sum = (scope: SnapshotRow["scope"]) => rows.filter((r) => r.scope === scope).reduce((s, r) => s.plus(r.value_eur), D(0));
    for (const s of ["account", "bucket", "instrument", "type", "currency"] as const) expect(sum(s).toFixed()).toBe("950");
    expect(rows.find((r) => r.scope === "instrument" && r.scope_id === "fa")?.value_eur).toBe("550");
    expect(rows.find((r) => r.scope === "bucket" && r.scope_id === "largo")?.invested_eur).toBe("900");
    expect(rows.find((r) => r.scope === "type" && r.scope_id === "fondo")?.invested_eur).toBe("0"); // flows only for total/account/bucket
  });

  it("never guesses a missing price: the instrument is left out and reported as a gap", () => {
    const withEth = [...txs, buy("2026-01-06", "eth", "1", "300")];
    const h = buildHistory(withEth, INS, ACC, series, "2026-01-16");
    expect(h.gaps).toEqual([{ instrumentId: "eth", firstDate: "2026-01-09", lastDate: "2026-01-16", dates: 2 }]);
    expect(total(h.rows, "2026-01-16").value_eur).toBe("650"); // 100 cash + 550 fund, ETH excluded
  });

  it("does not carry a price forward more than the stale limit", () => {
    expect(MAX_STALE_DAYS).toBe(10);
    const old: PriceSeries = new Map([["fa", px([["2026-01-05", "50"]])]]); // 11 days old on 2026-01-16
    const h = buildHistory(txs, INS, ACC, old, "2026-01-16");
    expect(h.gaps.map((g) => g.instrumentId)).toEqual(["fa"]);
    expect(total(h.rows, "2026-01-16").value_eur).toBe("400");
  });

  it("converts USD prices with the ECB rate of the day (USD per EUR)", () => {
    const stock = [tx("aportacion", "2026-01-02", { instrument_id: "eur", quantity: "200" }), tx("compra", "2026-01-05", { instrument_id: "st", quantity: "2", counter_instrument_id: "eur", counter_quantity: "-200" })];
    const s: PriceSeries = new Map([
      ["st", px([["2026-01-08", "110"]], "USD")],
      ["ecb", px([["2026-01-08", "1.10"]], "USD")],
    ]);
    const h = buildHistory(stock, INS, ACC, s, "2026-01-09");
    const dates = h.dates;
    expect(dates).toEqual(["2026-01-02", "2026-01-09"]);
    expect(total(h.rows, "2026-01-09").value_eur).toBe("200"); // 2 x 110 / 1.10; the 200 deposited were spent on the purchase
  });
});
