import { isCryptoSymbol, normalizeSymbol } from "./symbols";

// The user's quick watchlist of the chart (right-hand panel, ADR-0018 §C3). Pure: normalisation, add / remove, grouping and (de)serialisation.
// It lives in the browser's `localStorage` (one versioned key): nothing is written to Supabase.

export const WATCHLIST_KEY = "radar:charts:watchlist:v1";
export const WATCHLIST_VERSION = 1;
export const MAX_WATCHLIST = 60;

/** First-run list: representative US index ETFs, mega-cap equities, semiconductors and major crypto pairs. */
export const DEFAULT_WATCHLIST: readonly string[] = ["SPY", "QQQ", "NVDA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSM", "ASML", "BTCUSDT", "ETHUSDT"];

export type WatchGroup = "stocks" | "crypto";
export const GROUP_LABEL: Record<WatchGroup, string> = { stocks: "Acciones y ETF", crypto: "Cripto" };
export const groupOf = (symbol: string): WatchGroup => (isCryptoSymbol(symbol) ? "crypto" : "stocks");

/** The list split into its groups (stocks first), each keeping the order in which symbols were added. Empty groups are left out. */
export function grouped(list: readonly string[]): { group: WatchGroup; symbols: string[] }[] {
  return (["stocks", "crypto"] as const).map((group) => ({ group, symbols: list.filter((s) => groupOf(s) === group) })).filter((g) => g.symbols.length > 0);
}

export type AddResult = { list: string[]; added: string | null; error: string | null };

/** Adds a ticker typed by the user (`btcusdt`, `brk-b`, ` aapl `). Invalid, repeated or over-the-limit input leaves the list as it was and says why. */
export function addSymbol(list: readonly string[], raw: string): AddResult {
  const symbol = normalizeSymbol(raw);
  if (!symbol) return { list: [...list], added: null, error: "Ticker no válido. Solo valores de EE. UU., ETF, series macro (VIX, XAU, US10Y…), BTCUSDT y ETHUSDT" };
  if (list.includes(symbol)) return { list: [...list], added: null, error: `${symbol} ya está en la lista` };
  if (list.length >= MAX_WATCHLIST) return { list: [...list], added: null, error: `La lista admite hasta ${MAX_WATCHLIST} valores` };
  return { list: [...list, symbol], added: symbol, error: null };
}

export const removeSymbol = (list: readonly string[], symbol: string): string[] => list.filter((s) => s !== symbol);

export const serializeWatchlist = (list: readonly string[]): string => JSON.stringify({ v: WATCHLIST_VERSION, symbols: list });

/** What `serializeWatchlist` wrote. `null` = nothing usable stored (empty key, corrupt JSON, another version): the caller then uses the default list. An explicitly
 * empty list is valid (the user removed everything). Invalid or repeated symbols inside are dropped. */
export function parseWatchlist(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = data as { v?: unknown; symbols?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== WATCHLIST_VERSION || !Array.isArray(o.symbols)) return null;
  const out: string[] = [];
  for (const x of o.symbols) {
    const s = typeof x === "string" ? normalizeSymbol(x) : null;
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= MAX_WATCHLIST) break;
  }
  return out;
}

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadWatchlist(storage: StorageLike | null): string[] {
  try {
    return parseWatchlist(storage?.getItem(WATCHLIST_KEY)) ?? [...DEFAULT_WATCHLIST];
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}

/** Writes the list; false when the storage refuses (private mode, quota): the list then lives only in memory for the session. */
export function saveWatchlist(storage: StorageLike | null, list: readonly string[]): boolean {
  if (!storage) return false;
  try {
    storage.setItem(WATCHLIST_KEY, serializeWatchlist(list));
    return true;
  } catch {
    return false;
  }
}

/** Back to the first-run list. */
export function resetWatchlist(storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(WATCHLIST_KEY);
    return true;
  } catch {
    return false;
  }
}
