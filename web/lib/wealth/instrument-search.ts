// Instrument search for purchases (Patrimonio): any share of the S&P 500 universe (table `tickers`,
// already fed by the radar) or anything already in the catalog. Pure: no network, no database.
import type { Instrument } from "./types";

export type UniverseRow = { symbol: string; name: string | null };
export type Resolved =
  | { kind: "held"; instrument: Instrument }
  | { kind: "new"; symbol: string; name: string }
  | { kind: "error"; message: string };

const SEP = " · ";

/** Auxiliary pseudo-instruments (EURUSD, VIX, SPY...): priced series that are never held, so never offered as an asset. EUR cash itself is not one. */
export const isAuxiliary = (i: Pick<Instrument, "kind" | "ticker">): boolean => i.kind === "efectivo" && i.ticker !== "EUR";

/** Option text shown in the search list: «NVDA · NVIDIA Corp» or «IE000… · Fondo». */
export function optionLabel(i: Pick<Instrument, "ticker" | "isin" | "name">): string {
  return `${i.ticker ?? i.isin ?? i.name}${SEP}${i.name}`;
}

/** Options of the search list: the catalog first, then S&P 500 symbols not yet in the catalog. */
export function searchOptions(held: Instrument[], universe: UniverseRow[]): string[] {
  const owned = new Set(held.filter((i) => i.ticker).map((i) => (i.ticker as string).toUpperCase()));
  const heldOpts = held.filter((i) => i.kind !== "efectivo").map(optionLabel);
  const newOpts = universe.filter((u) => !owned.has(u.symbol.toUpperCase())).map((u) => `${u.symbol}${SEP}${u.name ?? u.symbol}`);
  return [...heldOpts, ...newOpts];
}

/** Turns what the user typed (an option or just a ticker / ISIN) into a catalog instrument or a new share. */
export function resolveQuery(query: string, held: Instrument[], universe: UniverseRow[]): Resolved {
  const head = query.split(SEP)[0]?.trim() ?? "";
  if (!head) return { kind: "error", message: "Escribe el nombre o el ticker del activo y elígelo de la lista" };
  const key = head.toUpperCase();
  const hit = held.find((i) => i.kind !== "efectivo" && ((i.ticker ?? "").toUpperCase() === key || (i.isin ?? "").toUpperCase() === key));
  if (hit) return { kind: "held", instrument: hit };
  const byName = held.filter((i) => i.kind !== "efectivo" && i.name.toLowerCase() === head.toLowerCase());
  if (byName.length === 1 && byName[0]) return { kind: "held", instrument: byName[0] };
  const u = universe.find((x) => x.symbol.toUpperCase() === key) ?? universe.filter((x) => (x.name ?? "").toLowerCase() === head.toLowerCase())[0];
  if (u) return { kind: "new", symbol: u.symbol.toUpperCase(), name: u.name ?? u.symbol };
  return { kind: "error", message: `No encuentro «${head}»: elígelo de la lista (acciones del S&P 500 y tu catálogo)` };
}

/** Catalog row for a share that is bought for the first time. LIBRE profile: the owner decides later. */
export function newShare(id: string, r: { symbol: string; name: string }): Instrument & { price_symbol: string } {
  return {
    id, kind: "accion", isin: null, ticker: r.symbol, coingecko_id: null, name: r.name, currency: "USD",
    price_source: "alpaca", analyzer_profile: "libre", sp500: true, price_symbol: r.symbol,
  };
}
