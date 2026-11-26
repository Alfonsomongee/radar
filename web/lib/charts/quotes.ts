import { isMacroSymbol } from "./macro";
import { parseYahooDaily } from "./parsers";
import { ALPACA_HISTORY_START, alpacaBarsUrl, alpacaEnd } from "./providers";
import { MAX_WATCHLIST } from "./watchlist";

// Last price and change of the watchlist symbols (ADR-0018 §C3). Pure: request construction and response parsing; the fetches are in quotes-data.ts (server,
// stocks) and in the client hook (crypto, straight from the browser to Binance). Display only.

export type Quote = {
  symbol: string;
  last: number;
  /** Reference close (previous session for stocks, the 24 h rolling open for crypto). */
  base: number | null;
  chg: number | null;
  chgPct: number | null;
  /** Unix seconds of the data point (stocks: the session of the last daily bar; crypto: the ticker's close time). */
  asOf: number;
  source: "alpaca" | "binance" | "yahoo";
  /** What `chg` is measured against: the previous daily close or the last 24 hours. */
  basis: "1d" | "24h";
};

const SYMBOL = /^[A-Z]{1,5}([.-][A-Z])?$/;
const CRYPTO_SUFFIX = /(USDT|USDC|BUSD)$/;
const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : typeof x === "number" ? x : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

function make(symbol: string, last: number, base: number | null, asOf: number, source: Quote["source"], basis: Quote["basis"]): Quote {
  const ok = base !== null && base > 0;
  return { symbol, last, base: ok ? base : null, chg: ok ? last - base : null, chgPct: ok ? (last / base - 1) * 100 : null, asOf, source, basis };
}

// ---- stocks: Alpaca daily bars, several symbols in one request ----

export type ParsedSymbols = { ok: true; symbols: string[] } | { ok: false; error: string };

/** `?symbols=AAPL,MSFT,BRK-B`: stocks and ETFs only (crypto is requested by the browser), unique, at most `MAX_WATCHLIST`. */
export function parseQuoteSymbols(sp: URLSearchParams): ParsedSymbols {
  const raw = (sp.get("symbols") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (raw.length === 0) return { ok: false, error: "Faltan símbolos" };
  const out: string[] = [];
  for (const r of raw) {
    if (CRYPTO_SUFFIX.test(r)) return { ok: false, error: "Los símbolos de cripto se piden desde el navegador (Binance), no desde esta ruta" };
    if (!SYMBOL.test(r) && !isMacroSymbol(r)) return { ok: false, error: `Símbolo no válido: ${r.slice(0, 12)}` };
    const s = isMacroSymbol(r) ? r : r.replace("-", ".");
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > MAX_WATCHLIST) return { ok: false, error: `Demasiados símbolos (máximo ${MAX_WATCHLIST})` };
  return { ok: true, symbols: out };
}

/** Daily bars of the last ~10 calendar days for all `symbols` at once (`feed=sip`, `adjustment=split`, `end` = now minus 16 minutes: the free plan's delay). */
export function alpacaQuotesUrl(symbols: readonly string[], nowMs: number): string {
  const start = new Date(nowMs - 10 * 86_400_000).toISOString().slice(0, 10);
  return alpacaBarsUrl({ symbol: symbols.join(","), timeframe: "1Day", start: start < ALPACA_HISTORY_START ? ALPACA_HISTORY_START : start, end: alpacaEnd(nowMs) });
}

type AlpacaBar = { t?: string; c?: number };

/** One quote per symbol that has at least one daily bar: the last bar's close against the close of the bar before it. Symbols without data are reported as missing. */
export function quotesFromAlpaca(json: unknown, symbols: readonly string[]): { quotes: Quote[]; missing: string[] } {
  const bars = (json as { bars?: Record<string, AlpacaBar[] | null> } | null)?.bars ?? {};
  const quotes: Quote[] = [];
  const missing: string[] = [];
  for (const symbol of symbols) {
    const list = (bars[symbol] ?? []).filter((b) => num(b.c) !== null && typeof b.t === "string" && Number.isFinite(Date.parse(b.t)));
    const last = list[list.length - 1];
    if (!last) {
      missing.push(symbol);
      continue;
    }
    const prev = list[list.length - 2];
    quotes.push(make(symbol, num(last.c) as number, prev ? num(prev.c) : null, Date.parse(`${(last.t as string).slice(0, 10)}T00:00:00Z`) / 1000, "alpaca", "1d"));
  }
  return { quotes, missing };
}

// ---- macro series: Yahoo daily candles (last ~10 days) ----

/** One quote for a macro alias from its Yahoo daily response: the last candle's close against the one before it (null when there are fewer than one candle). */
export function quoteFromYahooDaily(json: unknown, symbol: string): Quote | null {
  const bars = parseYahooDaily(json);
  const last = bars[bars.length - 1];
  if (!last) return null;
  return make(symbol, last.c, bars[bars.length - 2]?.c ?? null, last.t, "yahoo", "1d");
}

// ---- crypto: Binance 24 h ticker ----

/** `GET /api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT"]&type=MINI`: last price and the rolling 24 h open (the MINI answer has no percentage). */
export function binanceTickerUrl(base: string, symbols: readonly string[]): string {
  return `${base}/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols))}&type=MINI`;
}

export function quotesFromBinance(json: unknown): Quote[] {
  if (!Array.isArray(json)) return [];
  const out: Quote[] = [];
  for (const x of json as { symbol?: unknown; lastPrice?: unknown; openPrice?: unknown; closeTime?: unknown }[]) {
    const last = num(x.lastPrice);
    const close = num(x.closeTime);
    if (typeof x.symbol !== "string" || last === null || last <= 0 || close === null) continue;
    out.push(make(x.symbol, last, num(x.openPrice), Math.floor(close / 1000), "binance", "24h"));
  }
  return out;
}
