// Macro and market series of the advanced chart (indices, volatility, rates, metals, oil, dollar). Pure: the catalogue, the symbol aliases and the request / response
// shapes. The data come from Yahoo's public `v8/finance/chart` endpoint (the same one the module already uses as an intraday fallback), DAILY candles only: these
// instruments have no volume, no corporate calendar and, for rates, no price. Alpaca does not carry indices or futures. Display only: nothing here feeds the strategy.

export type MacroCategory = "indices" | "volatilidad" | "tipos" | "materias" | "divisas";

export type MacroSpec = {
  /** Symbol the Yahoo endpoint expects (`^VIX`, `GC=F`...). Never taken from the user: it comes from this table. */
  yahoo: string;
  name: string;
  category: MacroCategory;
  /** What the number is: index points, a yield in percent, or a price in dollars. */
  unit: "pts" | "%" | "$";
  /** Search aliases besides the symbol (Spanish and English). */
  words: string;
};

/** Aliases are URL-safe, upper-case and never collide with a US listing (GOLD, CL, SI or WTI are tickers; XAU, CRUDE and the rest are not). */
export const MACRO: Record<string, MacroSpec> = {
  SPX: { yahoo: "^GSPC", name: "S&P 500 (índice)", category: "indices", unit: "pts", words: "sp500 standard poor" },
  NDX: { yahoo: "^NDX", name: "Nasdaq 100 (índice)", category: "indices", unit: "pts", words: "nasdaq" },
  VIX: { yahoo: "^VIX", name: "VIX · volatilidad implícita S&P 500", category: "volatilidad", unit: "pts", words: "volatilidad miedo cboe" },
  VIX3M: { yahoo: "^VIX3M", name: "VIX a 3 meses", category: "volatilidad", unit: "pts", words: "volatilidad vix3m cboe" },
  US3M: { yahoo: "^IRX", name: "Letra del Tesoro EE. UU. 13 semanas", category: "tipos", unit: "%", words: "bonos tipos rendimiento treasury tbill" },
  US5Y: { yahoo: "^FVX", name: "Bono EE. UU. a 5 años (rendimiento)", category: "tipos", unit: "%", words: "bonos tipos rendimiento treasury" },
  US10Y: { yahoo: "^TNX", name: "Bono EE. UU. a 10 años (rendimiento)", category: "tipos", unit: "%", words: "bonos tipos rendimiento treasury" },
  US30Y: { yahoo: "^TYX", name: "Bono EE. UU. a 30 años (rendimiento)", category: "tipos", unit: "%", words: "bonos tipos rendimiento treasury" },
  XAU: { yahoo: "GC=F", name: "Oro (futuros GC)", category: "materias", unit: "$", words: "oro gold" },
  XAG: { yahoo: "SI=F", name: "Plata (futuros SI)", category: "materias", unit: "$", words: "plata silver" },
  CRUDE: { yahoo: "CL=F", name: "Petróleo WTI (futuros CL)", category: "materias", unit: "$", words: "petroleo oil wti crudo" },
  DXY: { yahoo: "DX-Y.NYB", name: "Índice del dólar (DXY)", category: "divisas", unit: "pts", words: "dolar usd divisas" },
};

export const MACRO_CATEGORY_LABEL: Record<MacroCategory, string> = { indices: "Índices", volatilidad: "Volatilidad", tipos: "Bonos y tipos", materias: "Materias primas", divisas: "Divisas" };

export const MACRO_SYMBOLS = Object.keys(MACRO);
export const isMacroSymbol = (s: string): boolean => Object.hasOwn(MACRO, s);
export const macroSpec = (s: string): MacroSpec | null => (isMacroSymbol(s) ? (MACRO[s] as MacroSpec) : null);

/** Macro entries matching what the user typed (symbol prefix, then name / keywords), for the watchlist search. */
export function searchMacro(query: string, limit = 6): { symbol: string; name: string }[] {
  const n = query.trim().toUpperCase();
  if (!n) return [];
  const plain = n.toLowerCase();
  const starts = MACRO_SYMBOLS.filter((s) => s.startsWith(n));
  // A word of the name or keywords must START with what was typed ("oro" finds gold, not "Tesoro").
  const rest = MACRO_SYMBOLS.filter((s) => !s.startsWith(n) && `${(MACRO[s] as MacroSpec).name} ${(MACRO[s] as MacroSpec).words}`.toLowerCase().split(/[^a-z0-9áéíóúñ]+/).some((w) => w.startsWith(plain)));
  return [...starts, ...rest].slice(0, limit).map((symbol) => ({ symbol, name: (MACRO[symbol] as MacroSpec).name }));
}

// ---- Yahoo daily request ----

export const MACRO_HISTORY_START = "2016-01-01";

export function yahooDailyUrl(alias: string, fromMs: number, toMs: number): string | null {
  const spec = macroSpec(alias);
  if (!spec) return null;
  const q = new URLSearchParams({ period1: String(Math.floor(fromMs / 1000)), period2: String(Math.floor(toMs / 1000)), interval: "1d", includePrePost: "false" });
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(spec.yahoo)}?${q}`;
}
