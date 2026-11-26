import { isMacroSymbol, MACRO, type MacroCategory } from "./macro";
import { isCryptoSymbol } from "./symbols";

// Categories of the watchlist (sectors and markets). Pure. A symbol's category comes from, in this order: crypto, the macro catalogue, a short table of ETFs and foreign
// listings that have no GICS sector, and finally the GICS sector / industry of the index members (Semiconductors is split out of Information Technology on purpose). Anything else is "Sin clasificar". Display only: categories never feed a signal.

export type CategoryId =
  | "semis"
  | "tecnologia"
  | "comunicacion"
  | "consumo-disc"
  | "consumo-basico"
  | "salud"
  | "financieras"
  | "industriales"
  | "energia"
  | "materiales"
  | "inmobiliario"
  | "servicios"
  | "indices"
  | "tipos"
  | "volatilidad"
  | "materias"
  | "divisas"
  | "cripto"
  | "otros";

/** Display order of the categories in the panel. */
export const CATEGORY_ORDER: readonly CategoryId[] = ["semis", "tecnologia", "comunicacion", "consumo-disc", "consumo-basico", "salud", "financieras", "industriales", "energia", "materiales", "inmobiliario", "servicios", "indices", "tipos", "volatilidad", "materias", "divisas", "cripto", "otros"];

export const CATEGORY_LABEL: Record<CategoryId, string> = {
  semis: "Semiconductores",
  tecnologia: "Tecnología",
  comunicacion: "Comunicación",
  "consumo-disc": "Consumo discrecional",
  "consumo-basico": "Consumo básico",
  salud: "Salud",
  financieras: "Financieras",
  industriales: "Industriales",
  energia: "Energía",
  materiales: "Materiales",
  inmobiliario: "Inmobiliario",
  servicios: "Servicios públicos",
  indices: "Índices y ETF",
  tipos: "Bonos y tipos",
  volatilidad: "Volatilidad",
  materias: "Materias primas",
  divisas: "Divisas",
  cripto: "Cripto",
  otros: "Sin clasificar",
};

const SECTOR: Record<string, CategoryId> = {
  "Information Technology": "tecnologia",
  "Communication Services": "comunicacion",
  "Consumer Discretionary": "consumo-disc",
  "Consumer Staples": "consumo-basico",
  "Health Care": "salud",
  Financials: "financieras",
  Industrials: "industriales",
  Energy: "energia",
  Materials: "materiales",
  "Real Estate": "inmobiliario",
  Utilities: "servicios",
};

const MACRO_CATEGORY: Record<MacroCategory, CategoryId> = { indices: "indices", volatilidad: "volatilidad", tipos: "tipos", materias: "materias", divisas: "divisas" };

/** ETFs and foreign listings (no GICS sector in the index table). Extend it when a symbol lands in "Sin clasificar". */
export const KNOWN: Readonly<Record<string, CategoryId>> = {
  // index and broad ETFs
  SPY: "indices", VOO: "indices", VTI: "indices", QQQ: "indices", DIA: "indices", IWM: "indices", EEM: "indices", VEA: "indices", EFA: "indices", ACWI: "indices", VT: "indices",
  // sector ETFs
  SMH: "semis", SOXX: "semis", XLK: "tecnologia", XLC: "comunicacion", XLY: "consumo-disc", XLP: "consumo-basico", XLV: "salud", XLF: "financieras", XLI: "industriales", XLE: "energia", XLB: "materiales", XLRE: "inmobiliario", XLU: "servicios",
  // commodities, bonds, volatility, dollar
  GLD: "materias", IAU: "materias", SLV: "materias", GDX: "materias", USO: "materias", DBC: "materias",
  TLT: "tipos", IEF: "tipos", SHY: "tipos", AGG: "tipos", BND: "tipos", LQD: "tipos", HYG: "tipos",
  VIXY: "volatilidad", UVXY: "volatilidad", SVXY: "volatilidad",
  UUP: "divisas",
  // foreign semiconductors and bitcoin proxies that are not index members
  TSM: "semis", ASML: "semis", ARM: "semis", MSTR: "tecnologia",
};

/** A selectable symbol of the watchlist / symbol picker: index members carry their GICS sector and industry. */
export type WatchItem = { symbol: string; name: string; sector?: string | null; industry?: string | null };

export type SymbolInfo = { sector?: string | null; industry?: string | null };

export function categoryOf(symbol: string, info?: SymbolInfo): CategoryId {
  if (isCryptoSymbol(symbol)) return "cripto";
  if (isMacroSymbol(symbol)) return MACRO_CATEGORY[(MACRO[symbol] as { category: MacroCategory }).category];
  const known = KNOWN[symbol];
  if (known) return known;
  if (info?.industry && /semiconductor/i.test(info.industry)) return "semis";
  return (info?.sector ? SECTOR[info.sector] : undefined) ?? "otros";
}

export type CategoryGroup = { id: CategoryId; label: string; symbols: string[] };

/** The list split by category in the display order (each keeping the order in which symbols were added); empty categories are left out. */
export function groupByCategory(list: readonly string[], infoOf: (symbol: string) => SymbolInfo | undefined): CategoryGroup[] {
  const by = new Map<CategoryId, string[]>();
  for (const s of list) {
    const c = categoryOf(s, infoOf(s));
    by.set(c, [...(by.get(c) ?? []), s]);
  }
  return CATEGORY_ORDER.filter((id) => by.has(id)).map((id) => ({ id, label: CATEGORY_LABEL[id], symbols: by.get(id) as string[] }));
}

/** Mean daily change (%) of the category's symbols that have a quote; null when none has. */
export function meanChange(symbols: readonly string[], chgPctOf: (symbol: string) => number | null | undefined): number | null {
  const v = symbols.map(chgPctOf).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
