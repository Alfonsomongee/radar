// Orientative Spanish tax report per fiscal year, derived from the ledger (docs/PORTFOLIO.md §7).
// Pure: it re-derives the FIFO lots on every call and adds nothing that is not in the ledger.
//
// Four blocks per year: transmissions (each FIFO disposal, in EUR), income (dividends, interest,
// rewards), summary (net result per category, NO compensation between categories or years) and
// incidents (anything that makes the figures doubtful, including anti-churning warnings).
// The report is "calculado, no declarado": nothing here can mark an item as filed. PROVISIONAL rules:
// to be confirmed with an advisor.
import { type Disposal, deriveLots, type Income, type Issue } from "./lots";
import { D, type Dec, eur2, ZERO } from "./money";
import { washSaleRule, washSaleWindow } from "./tax-rules";
import type { Account, Instrument, InstrumentKind, TransferLink, Tx } from "./types";

export const TAX_HEADER = "Orientativo. No sustituye a un asesor. Estado: calculado, no declarado";
/** First fiscal year the report covers. */
export const FIRST_FISCAL_YEAR = 2024;

export type Category = "fondos" | "acciones" | "cripto";
export const CATEGORY_LABEL: Record<Category, string> = { fondos: "Fondos de inversión", acciones: "Acciones y ETF", cripto: "Criptoactivos" };
const CATEGORIES: Category[] = ["fondos", "acciones", "cripto"];

/** Category of a transmission; ETFs are taxed like shares. Cash has none. */
export function categoryOf(kind: InstrumentKind): Category | null {
  switch (kind) {
    case "fondo": return "fondos";
    case "accion":
    case "etf": return "acciones";
    case "cripto": return "cripto";
    case "efectivo": return null;
  }
}

const madrid = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
/** Calendar date (YYYY-MM-DD) of an instant in Spain: the fiscal year follows the Spanish date, not UTC. */
export const madridDate = (iso: string): string => madrid.format(new Date(iso));
export const fiscalYear = (iso: string): number => Number(madridDate(iso).slice(0, 4));

/** Years to report: from 2024 to the current year in Spain, plus any year (even earlier) in which the ledger has movements. Never expires on 1 January. */
export function fiscalYearsFor(txs: Pick<Tx, "occurred_at">[], now: Date = new Date()): number[] {
  const set = new Set<number>();
  for (let y = FIRST_FISCAL_YEAR; y <= fiscalYear(now.toISOString()); y++) set.add(y);
  for (const t of txs) set.add(fiscalYear(t.occurred_at));
  return [...set].sort((a, b) => a - b);
}

export type WashWarning = { advisoryOnly: boolean; window: string; purchases: { date: string; txId: string }[] };

export type Transmission = {
  txId: string;
  lotTxId: string | null;
  date: string; // transfer date (Madrid)
  acquiredAt: string; // acquisition date (inherited through a fund switch)
  inherited: boolean;
  asset: string;
  isin: string | null;
  kind: InstrumentKind;
  category: Category;
  qty: Dec;
  proceedsEur: Dec; // gross of the sale fee
  feeEur: Dec; // sale fee
  costEur: Dec; // includes the purchase fee
  resultEur: Dec; // (proceeds - fee) - cost
  platform: string;
  via: Disposal["via"];
  washSale: WashWarning | null;
};

export type IncomeRow = { txId: string; date: string; type: Income["type"]; asset: string; grossEur: Dec; withholdingEur: Dec; netEur: Dec; platform: string; needsClassification: boolean };

export type IncidentGroup = "lote_por_revisar" | "salida_sin_conciliar" | "traspaso_pendiente" | "antiaplicacion" | "antiaplicacion_cripto" | "otros";
export const INCIDENT_LABEL: Record<IncidentGroup, string> = {
  lote_por_revisar: "Lote o movimiento por revisar",
  salida_sin_conciliar: "Salida sin conciliar",
  traspaso_pendiente: "Traspaso pendiente",
  antiaplicacion: "Posible pérdida no computable (recompra)",
  antiaplicacion_cripto: "Aviso orientativo en cripto (recompra)",
  otros: "Otras incidencias",
};
export type Incident = { group: IncidentGroup; date: string | null; message: string };

export type CategorySummary = { category: Category; gainsEur: Dec; lossesEur: Dec; netEur: Dec; lossesWithWarningEur: Dec; count: number };
export type TaxYearReport = {
  year: number;
  transmissions: Transmission[];
  incomes: IncomeRow[];
  incomeTotals: { grossEur: Dec; withholdingEur: Dec; netEur: Dec };
  summary: { byCategory: CategorySummary[]; totalNetEur: Dec };
  incidents: Incident[];
};

type Input = { txs: Tx[]; instruments: Instrument[]; accounts: Account[]; links: TransferLink[]; years?: readonly number[] };

const ISSUE_GROUP: Record<Issue["code"], IncidentGroup> = {
  revisar: "lote_por_revisar",
  sin_valor: "lote_por_revisar",
  envio_sin_pareja: "salida_sin_conciliar",
  traspaso_pendiente: "traspaso_pendiente",
  traspaso_sin_enlace: "traspaso_pendiente",
  traspaso_no_fondo: "traspaso_pendiente",
  sin_lote: "otros",
  comision_no_valorable: "otros",
  recepcion_sin_origen: "otros",
  ajuste: "otros",
};

/**
 * Sale fee in EUR when it is paid in cash. A fee paid in another asset (e.g. a crypto sale whose fee is charged in crypto) is
 * NOT valued here: the result is still right (the lot engine nets it out of the proceeds when it can value it, and flags
 * `comision_no_valorable` when it cannot), but the «Comisión» column shows 0 and «Valor transmisión» appears net of that fee.
 * PROVISIONAL / for P4: value the fee in EUR at the transaction's value and show it in the column.
 */
function cashFee(t: Tx | undefined, cash: ReadonlySet<string>): Dec {
  if (!t) return ZERO;
  const fee = D(t.fee);
  return t.fee_instrument_id !== null && cash.has(t.fee_instrument_id) ? fee.abs() : ZERO;
}

/** Does `t` bring units of `instrumentId` into the portfolio (a purchase, a swap leg, a reward)? */
function acquires(t: Tx, instrumentId: string): boolean {
  if (t.type === "compra" || t.type === "recompensa" || t.type === "staking" || t.type === "airdrop") return t.instrument_id === instrumentId && D(t.quantity).gt(0);
  if (t.type === "permuta") {
    if (t.instrument_id === instrumentId) return D(t.quantity).gt(0);
    return t.counter_instrument_id === instrumentId && D(t.counter_quantity).gt(0);
  }
  return false;
}

export function taxReport({ txs, instruments, accounts, links, years = fiscalYearsFor(txs) }: Input): TaxYearReport[] {
  const ins = new Map(instruments.map((i) => [i.id, i]));
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const txById = new Map(txs.map((t) => [t.id, t]));
  const cash = new Set(instruments.filter((i) => i.kind === "efectivo").map((i) => i.id));
  const lots = deriveLots(txs, instruments, links);
  const name = (id: string | null) => {
    const i = id ? ins.get(id) : undefined;
    return i ? (i.ticker ?? i.name) : "Efectivo de la cuenta";
  };
  const platform = (t: Tx | undefined) => {
    const a = t ? acc.get(t.account_id) : undefined;
    return a ? `${a.entity} · ${a.name}` : "—";
  };

  // An adjustment is not a transmission (it never creates a result): it is only an incident.
  const real = lots.disposals.filter((d) => d.via !== "ajuste");
  const unitsBySale = new Map<string, Dec>();
  const lotsOfSale = new Map<string, Set<string>>();
  for (const d of real) {
    unitsBySale.set(d.txId, (unitsBySale.get(d.txId) ?? ZERO).plus(d.qty));
    if (d.lotTxId) lotsOfSale.set(d.txId, (lotsOfSale.get(d.txId) ?? new Set()).add(d.lotTxId));
  }
  const acquisitions = (instrumentId: string) => txs.filter((t) => acquires(t, instrumentId)).map((t) => ({ txId: t.id, date: madridDate(t.occurred_at) }));

  const washFor = (d: Disposal, date: string, result: Dec): WashWarning | null => {
    if (!result.isNegative() || result.isZero()) return null;
    const w = washSaleWindow(d.kind, date);
    if (!w) return null;
    const own = lotsOfSale.get(d.txId) ?? new Set<string>(); // the lots sold in this very transaction are not a repurchase
    const hits = acquisitions(d.instrumentId).filter((a) => a.txId !== d.txId && !own.has(a.txId) && a.date >= w.from && a.date <= w.to);
    return hits.length ? { advisoryOnly: w.advisoryOnly, window: `${w.from} a ${w.to}`, purchases: hits } : null;
  };

  const out: TaxYearReport[] = [];
  for (const year of years) {
    const transmissions: Transmission[] = [];
    for (const d of real) {
      const date = madridDate(d.at);
      if (Number(date.slice(0, 4)) !== year) continue;
      const category = categoryOf(d.kind);
      if (!category) continue;
      const sale = txById.get(d.txId);
      const total = unitsBySale.get(d.txId) ?? d.qty;
      const fee = total.isZero() ? ZERO : cashFee(sale, cash).times(d.qty).div(total);
      const instrument = ins.get(d.instrumentId);
      const result = d.gainEur; // proceeds are already net of the sale fee, and the cost includes the purchase fee
      transmissions.push({
        txId: d.txId, lotTxId: d.lotTxId, date, acquiredAt: madridDate(d.acquiredAt), inherited: d.lotOrigin === "traspaso",
        asset: name(d.instrumentId), isin: instrument?.isin ?? null, kind: d.kind, category, qty: d.qty,
        proceedsEur: d.proceedsEur.plus(fee), feeEur: fee, costEur: d.costEur, resultEur: result, platform: platform(sale), via: d.via,
        washSale: washFor(d, date, result),
      });
    }
    transmissions.sort((a, b) => a.date.localeCompare(b.date) || a.asset.localeCompare(b.asset) || a.acquiredAt.localeCompare(b.acquiredAt));

    const incomes: IncomeRow[] = lots.incomes
      .filter((i) => fiscalYear(i.at) === year)
      .map((i) => {
        const t = txById.get(i.txId);
        const source = i.type === "dividendo" || i.type === "interes" ? (t?.counter_instrument_id ?? null) : i.instrumentId;
        return { txId: i.txId, date: madridDate(i.at), type: i.type, asset: name(source), grossEur: i.grossEur, withholdingEur: i.withholdingEur, netEur: i.netEur, platform: platform(t), needsClassification: i.needsClassification };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const sumOf = (f: (r: IncomeRow) => Dec) => incomes.reduce((s, r) => s.plus(f(r)), ZERO);

    const byCategory: CategorySummary[] = CATEGORIES.map((category) => {
      const rows = transmissions.filter((t) => t.category === category);
      const gains = rows.reduce((s, r) => (r.resultEur.gt(0) ? s.plus(r.resultEur) : s), ZERO);
      const losses = rows.reduce((s, r) => (r.resultEur.lt(0) ? s.plus(r.resultEur) : s), ZERO);
      const warned = rows.reduce((s, r) => (r.resultEur.lt(0) && r.washSale && !r.washSale.advisoryOnly ? s.plus(r.resultEur) : s), ZERO);
      return { category, gainsEur: gains, lossesEur: losses, netEur: gains.plus(losses), lossesWithWarningEur: warned, count: rows.length };
    });

    const incidents: Incident[] = [];
    for (const is of lots.issues) {
      const t = txById.get(is.txId);
      if (!t || fiscalYear(t.occurred_at) !== year) continue;
      incidents.push({ group: ISSUE_GROUP[is.code], date: madridDate(t.occurred_at), message: `${name(is.instrumentId)}: ${is.message}` });
    }
    const flagged = new Set<string>();
    for (const r of transmissions) {
      if (r.via !== "ajuste" && real.some((d) => d.txId === r.txId && d.lotTxId === r.lotTxId && d.lotReview) && !flagged.has(`${r.txId}|${r.lotTxId}`)) {
        flagged.add(`${r.txId}|${r.lotTxId}`);
        incidents.push({ group: "lote_por_revisar", date: r.date, message: `${r.asset}: la transmisión del ${r.date} consume un lote adquirido el ${r.acquiredAt} que está por revisar; su coste puede cambiar.` });
      }
    }
    const warnedSales = new Set<string>();
    for (const r of transmissions) {
      if (!r.washSale || warnedSales.has(`${r.txId}|${r.asset}`)) continue;
      warnedSales.add(`${r.txId}|${r.asset}`);
      const loss = transmissions.filter((x) => x.txId === r.txId && x.resultEur.lt(0)).reduce((s, x) => s.plus(x.resultEur), ZERO);
      const rule = washSaleRule(r.kind);
      const when = r.washSale.purchases.map((p) => p.date).join(", ");
      incidents.push({
        group: r.washSale.advisoryOnly ? "antiaplicacion_cripto" : "antiaplicacion",
        date: r.date,
        message: `${r.asset}: pérdida de ${eur2(loss)} EUR el ${r.date} con compras del mismo activo (${when}) dentro de la ventana (${r.washSale.window}, ${rule?.label ?? ""}). ${r.washSale.advisoryOnly ? "Aviso orientativo: la norma no cubre claramente la cripto." : "La pérdida podría no computarse y diferirse (art. 33.5.f LIRPF); este informe NO la excluye: consúltalo con un asesor."}`,
      });
    }
    incidents.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.group.localeCompare(b.group));

    out.push({
      year, transmissions, incomes,
      incomeTotals: { grossEur: sumOf((r) => r.grossEur), withholdingEur: sumOf((r) => r.withholdingEur), netEur: sumOf((r) => r.netEur) },
      summary: { byCategory, totalNetEur: byCategory.reduce((s, c) => s.plus(c.netEur), ZERO) },
      incidents,
    });
  }
  return out;
}

// --- CSV (Spanish Excel: ';' separator, decimal comma, UTF-8 BOM) -----------------------------------

const cell = (x: string): string => (/[;"\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
const num = (x: Dec): string => eur2(x).replace(".", ",");
const qty = (x: Dec): string => x.toFixed().replace(".", ",");

export function taxCsv(r: TaxYearReport): string {
  const L: string[][] = [];
  const blank = () => L.push([]);
  L.push([TAX_HEADER]);
  L.push([`Ejercicio ${r.year}`, "Importes en EUR; el coste incluye la comisión de compra y el importe de transmisión es bruto de la comisión de venta"]);
  blank();
  L.push(["TRANSMISIONES"]);
  L.push(["Fecha transmisión", "Activo", "ISIN", "Categoría", "Fecha adquisición", "Origen del lote", "Cantidad", "Valor de transmisión", "Comisión de venta", "Coste de adquisición", "Resultado", "Plataforma", "Aviso recompra"]);
  for (const t of r.transmissions) {
    L.push([t.date, t.asset, t.isin ?? "", CATEGORY_LABEL[t.category], t.acquiredAt, t.inherited ? "heredado por traspaso" : t.via, qty(t.qty), num(t.proceedsEur), num(t.feeEur), num(t.costEur), num(t.resultEur), t.platform, t.washSale ? `${t.washSale.advisoryOnly ? "orientativo cripto" : "posible antiaplicación"}: ${t.washSale.window}` : ""]);
  }
  blank();
  L.push(["RENDIMIENTOS"]);
  L.push(["Fecha", "Tipo", "Activo", "Bruto", "Retención", "Neto", "Plataforma", "Clasificación"]);
  for (const i of r.incomes) L.push([i.date, i.type, i.asset, num(i.grossEur), num(i.withholdingEur), num(i.netEur), i.platform, i.needsClassification ? "pendiente de clasificar" : ""]);
  L.push(["Total", "", "", num(r.incomeTotals.grossEur), num(r.incomeTotals.withholdingEur), num(r.incomeTotals.netEur)]);
  blank();
  L.push(["RESUMEN (sin compensar entre categorías ni con otros ejercicios)"]);
  L.push(["Categoría", "Operaciones", "Ganancias", "Pérdidas", "Resultado neto", "Pérdidas con aviso de recompra"]);
  for (const c of r.summary.byCategory) L.push([CATEGORY_LABEL[c.category], String(c.count), num(c.gainsEur), num(c.lossesEur), num(c.netEur), num(c.lossesWithWarningEur)]);
  L.push(["Total", "", "", "", num(r.summary.totalNetEur)]);
  blank();
  L.push(["INCIDENCIAS"]);
  L.push(["Fecha", "Tipo", "Detalle"]);
  for (const i of r.incidents) L.push([i.date ?? "", INCIDENT_LABEL[i.group], i.message]);
  return `﻿${L.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}
