import { describe, expect, it } from "vitest";
import { at, buy, INSTRUMENTS, sell, tx } from "./fixtures";
import { categoryOf, fiscalYear, fiscalYearsFor, madridDate, TAX_HEADER, taxCsv, taxReport } from "./tax-es";
import type { Account, Tx } from "./types";

const ACCOUNTS: Account[] = [{ id: "acc1", entity: "Broker", name: "Principal", kind: "broker", currency: "EUR", bucket: "largo", status: "active", notes: null }];
const report = (txs: Tx[], years = [2024, 2025, 2026]) => taxReport({ txs, instruments: INSTRUMENTS, accounts: ACCOUNTS, links: [], years });
const year = (txs: Tx[], y: number) => at(report(txs, [y]), 0);
const eur = (x: { toFixed: (dp?: number) => string }) => x.toFixed(2);

describe("fiscal year", () => {
  it("follows the Spanish calendar date, not UTC", () => {
    expect(madridDate("2025-12-31T23:30:00Z")).toBe("2026-01-01"); // 00:30 in Madrid
    expect(fiscalYear("2025-12-31T22:30:00Z")).toBe(2025);
    expect(fiscalYear("2025-06-30T22:30:00Z")).toBe(2025); // summer: UTC+2
  });
  it("ETFs are taxed like shares; cash has no category", () => {
    expect([categoryOf("fondo"), categoryOf("etf"), categoryOf("accion"), categoryOf("cripto"), categoryOf("efectivo")]).toEqual(["fondos", "acciones", "acciones", "cripto", null]);
  });
  it("a sale just before midnight UTC on 31 December belongs to the next fiscal year", () => {
    const txs = [buy("2025-01-10", "st", "1", "100"), sell("2025-12-31", "st", "1", "150", "0", { occurred_at: "2025-12-31T23:30:00Z" })];
    expect(year(txs, 2025).transmissions).toHaveLength(0);
    expect(year(txs, 2026).transmissions).toHaveLength(1);
  });
});

describe("fiscal years", () => {
  it("run from 2024 to the current year in Spain, so the list does not expire on 1 January", () => {
    expect(fiscalYearsFor([], new Date("2026-11-13T10:00:00Z"))).toEqual([2024, 2025, 2026]);
    expect(fiscalYearsFor([], new Date("2027-01-01T08:00:00Z"))).toEqual([2024, 2025, 2026, 2027]);
    expect(fiscalYearsFor([], new Date("2026-12-31T23:30:00Z"))).toEqual([2024, 2025, 2026, 2027]); // already 2027 in Madrid
  });
  it("adds any year with movements, including earlier ones", () => {
    const t = (d: string) => ({ occurred_at: `${d}T12:00:00Z` });
    expect(fiscalYearsFor([t("2022-05-01"), t("2025-02-01")], new Date("2026-11-13T10:00:00Z"))).toEqual([2022, 2024, 2025, 2026]);
  });
  it("taxReport covers them by default", () => {
    const r = taxReport({ txs: [buy("2023-03-01", "st", "1", "10")], instruments: INSTRUMENTS, accounts: ACCOUNTS, links: [] });
    expect(r.map((y) => y.year)).toContain(2023);
  });
});

describe("transmissions", () => {
  const txs = [buy("2025-01-01", "fa", "10", "100", "1"), buy("2025-02-01", "fa", "10", "200"), sell("2025-03-01", "fa", "15", "450", "5")];
  const y = year(txs, 2025);
  it("lists each FIFO disposal with acquisition date, gross proceeds, fee, cost and result", () => {
    expect(y.transmissions).toHaveLength(2);
    const [a, b] = y.transmissions;
    expect([a?.acquiredAt, b?.acquiredAt]).toEqual(["2025-01-01", "2025-02-01"]);
    expect(eur((a as NonNullable<typeof a>).proceedsEur.plus((b as NonNullable<typeof b>).proceedsEur))).toBe("450.00"); // gross of the fee
    expect(eur((a as NonNullable<typeof a>).feeEur.plus((b as NonNullable<typeof b>).feeEur))).toBe("5.00");
    expect(eur((a as NonNullable<typeof a>).costEur)).toBe("101.00"); // the purchase fee is in the cost
    expect(eur((a as NonNullable<typeof a>).resultEur.plus((b as NonNullable<typeof b>).resultEur))).toBe("244.00"); // 445 - (101 + 100): all of lot 1 and half of lot 2
    expect(a?.platform).toBe("Broker · Principal");
    expect(a?.category).toBe("fondos");
  });
  it("other years stay empty", () => {
    expect(year(txs, 2024).transmissions).toHaveLength(0);
    expect(year(txs, 2026).transmissions).toHaveLength(0);
  });
  it("a manual adjustment is not a transmission", () => {
    const adj = [buy("2025-01-01", "st", "5", "500"), tx("ajuste", "2025-06-01", { instrument_id: "st", quantity: "-2", adjust_reason: "corrección" })];
    const r = year(adj, 2025);
    expect(r.transmissions).toHaveLength(0);
    expect(r.incidents.some((i) => i.group === "otros" && i.message.includes("Ajuste"))).toBe(true);
  });
});

describe("summary", () => {
  const txs = [
    buy("2025-01-01", "fa", "10", "100"), sell("2025-06-01", "fa", "10", "70"), // fund: -30
    buy("2025-01-01", "st", "1", "100"), sell("2025-06-01", "st", "1", "180"), // share: +80
    buy("2025-01-01", "eth", "1", "100"), sell("2025-06-01", "eth", "0.5", "80"), // crypto: +30
  ];
  it("gives the net result per category and the total, with no compensation between them", () => {
    const s = year(txs, 2025).summary;
    const by = Object.fromEntries(s.byCategory.map((c) => [c.category, c]));
    expect([eur(by.fondos?.netEur as never), eur(by.acciones?.netEur as never), eur(by.cripto?.netEur as never)]).toEqual(["-30.00", "80.00", "30.00"]);
    expect(eur(by.fondos?.lossesEur as never)).toBe("-30.00");
    expect(eur(by.acciones?.lossesEur as never)).toBe("0.00");
    expect(eur(s.totalNetEur)).toBe("80.00");
  });
  it("a loss in one year is not carried against the gains of another", () => {
    const two = [buy("2024-01-01", "st", "1", "100"), sell("2024-06-01", "st", "1", "40"), buy("2025-01-01", "st", "1", "100"), sell("2025-06-01", "st", "1", "150")];
    expect(eur(year(two, 2024).summary.totalNetEur)).toBe("-60.00");
    expect(eur(year(two, 2025).summary.totalNetEur)).toBe("50.00");
  });
});

describe("income", () => {
  const txs = [
    tx("dividendo", "2025-05-01", { instrument_id: "eur", quantity: "8.5", withholding_eur: "1.5", counter_instrument_id: "st" }),
    tx("interes", "2025-12-31", { instrument_id: "eur", quantity: "1.62", withholding_eur: "0.38" }),
    buy("2025-01-01", "eth", "1", "100"),
    tx("recompensa", "2025-07-01", { instrument_id: "eth", quantity: "0.01", value_eur: "20" }),
  ];
  it("keeps gross, withholding and net apart, with the source asset when known", () => {
    const r = year(txs, 2025);
    expect(r.incomes.map((i) => [i.date, i.type, i.asset, eur(i.grossEur), eur(i.withholdingEur), eur(i.netEur)])).toEqual([
      ["2025-05-01", "dividendo", "STK", "10.00", "1.50", "8.50"],
      ["2025-07-01", "recompensa", "ETH", "20.00", "0.00", "20.00"],
      ["2025-12-31", "interes", "Efectivo de la cuenta", "2.00", "0.38", "1.62"],
    ]);
    expect(r.incomes.find((i) => i.type === "recompensa")?.needsClassification).toBe(true);
    expect([eur(r.incomeTotals.grossEur), eur(r.incomeTotals.withholdingEur), eur(r.incomeTotals.netEur)]).toEqual(["32.00", "1.88", "30.12"]);
  });
});

describe("anti-churning warnings", () => {
  const loss = (extra: Tx[]) => year([buy("2025-01-01", "st", "1", "100"), sell("2025-06-15", "st", "1", "60"), ...extra], 2025);
  it("warns of a repurchase within 2 months after a loss on shares, and does not exclude the loss", () => {
    const r = loss([buy("2025-07-20", "st", "1", "70")]);
    const t = at(r.transmissions, 0);
    expect(t.washSale?.advisoryOnly).toBe(false);
    expect(t.washSale?.purchases.map((p) => p.date)).toEqual(["2025-07-20"]);
    expect(eur(t.resultEur)).toBe("-40.00"); // never applied by itself
    expect(r.incidents.some((i) => i.group === "antiaplicacion")).toBe(true);
    expect(eur(r.summary.byCategory.find((c) => c.category === "acciones")?.lossesWithWarningEur as never)).toBe("-40.00");
  });
  it("warns of a repurchase in the 2 months BEFORE the sale too", () => {
    const r = year([buy("2025-01-01", "st", "1", "100"), buy("2025-05-01", "st", "1", "90"), sell("2025-06-15", "st", "1", "60")], 2025);
    expect(at(r.transmissions, 0).washSale?.purchases.map((p) => p.date)).toEqual(["2025-05-01"]);
  });
  it("no warning outside the window, nor for the lot that is being sold, nor on a gain", () => {
    expect(at(loss([buy("2025-09-20", "st", "1", "70")]).transmissions, 0).washSale).toBeNull(); // 3 months later
    expect(at(loss([]).transmissions, 0).washSale).toBeNull(); // the only purchase is the sold lot
    const gain = year([buy("2025-01-01", "st", "1", "100"), sell("2025-06-15", "st", "1", "160"), buy("2025-07-01", "st", "1", "150")], 2025);
    expect(at(gain.transmissions, 0).washSale).toBeNull();
  });
  it("lots sold in the same transaction do not count as a repurchase", () => {
    const r = year([buy("2025-05-20", "st", "1", "100"), buy("2025-06-01", "st", "1", "100"), sell("2025-06-15", "st", "2", "120")], 2025);
    expect(r.transmissions.every((t) => t.washSale === null)).toBe(true);
  });
  it("funds use a 1-year window", () => {
    const base = [buy("2025-01-01", "fa", "10", "100"), sell("2025-03-01", "fa", "10", "70")];
    expect(at(year([...base, buy("2025-11-01", "fa", "1", "10")], 2025).transmissions, 0).washSale).not.toBeNull(); // 8 months: inside
    expect(at(year([...base, buy("2026-03-02", "fa", "1", "10")], 2025).transmissions, 0).washSale).toBeNull(); // just outside
  });
  it("crypto gets a separate advisory notice, not counted as a warned loss", () => {
    const r = year([buy("2025-01-01", "eth", "1", "100"), sell("2025-06-01", "eth", "1", "60"), buy("2025-06-20", "eth", "1", "70")], 2025);
    expect(at(r.transmissions, 0).washSale?.advisoryOnly).toBe(true);
    expect(r.incidents.map((i) => i.group)).toContain("antiaplicacion_cripto");
    expect(r.incidents.map((i) => i.group)).not.toContain("antiaplicacion");
    expect(eur(r.summary.byCategory.find((c) => c.category === "cripto")?.lossesWithWarningEur as never)).toBe("0.00");
  });
});

describe("incidents", () => {
  it("collects lots under review, unreconciled outflows and pending switches in their own fiscal year", () => {
    const txs = [
      buy("2025-01-01", "st", "1", "100", "0", { status: "revisar", review_reason: "importe dudoso" }),
      sell("2025-06-01", "st", "1", "120"),
      buy("2025-02-01", "eth", "1", "100"),
      tx("envio", "2025-03-01", { instrument_id: "eth", quantity: "-1" }),
      buy("2025-02-01", "fa", "5", "50"),
      tx("traspaso_salida", "2025-04-01", { instrument_id: "fa", quantity: "-5" }),
    ];
    const r = year(txs, 2025);
    const groups = new Set(r.incidents.map((i) => i.group));
    expect(groups).toEqual(new Set(["lote_por_revisar", "salida_sin_conciliar", "traspaso_pendiente"]));
    expect(r.incidents.some((i) => i.message.includes("lote adquirido el 2025-01-01"))).toBe(true);
    expect(year(txs, 2024).incidents).toHaveLength(0);
  });
  it("a sale without any lot is reported and keeps cost 0", () => {
    const r = year([sell("2025-06-01", "st", "1", "100")], 2025);
    expect(eur(at(r.transmissions, 0).costEur)).toBe("0.00");
    expect(r.incidents.some((i) => i.message.includes("sin lote"))).toBe(true);
  });
});

describe("CSV", () => {
  const r = year([buy("2025-01-01", "fa", "10", "100.50"), sell("2025-03-01", "fa", "10", "130.25", "1.25")], 2025);
  const csv = taxCsv(r);
  it("has a BOM, the fixed header, ';' separators and decimal commas", () => {
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(TAX_HEADER);
    expect(csv).toContain("TRANSMISIONES");
    expect(csv).toContain("RENDIMIENTOS");
    expect(csv).toContain("RESUMEN");
    expect(csv).toContain("INCIDENCIAS");
    expect(csv).toContain("2025-03-01;Fondo A;IE0000000001;Fondos de inversión;2025-01-01;venta;10;130,25;1,25;100,50;28,50;Broker · Principal;");
  });
  it("quotes cells that contain separators", () => {
    const withSemicolon = taxCsv({ ...r, incidents: [{ group: "otros", date: "2025-01-01", message: "a; b" }] });
    expect(withSemicolon).toContain('"a; b"');
  });
  it("states that it is calculated, never filed", () => {
    expect(TAX_HEADER).toBe("Orientativo. No sustituye a un asesor. Estado: calculado, no declarado");
    expect(csv.match(/declarado/g)).toHaveLength(1); // only inside the fixed header
  });
});
