import { isMacroSymbol } from "./macro";
import type { IntradayTf, RouteTf } from "./types";

// Pure request construction for the stock providers (ADR-0018). No network here: fetchers are in stock-data.ts.

/** Alpaca `feed=sip` on the free plan only serves data whose `end` is at least 15 minutes old (we use 16). */
export const ALPACA_DELAY_MINUTES = 15;
export const ALPACA_HISTORY_START = "2016-01-01";

export type IntradayPlan = {
  alpaca: "5Min" | "15Min" | "30Min";
  yahoo: "5m" | "15m" | "30m";
  /** Source granularity in minutes. */
  step: number;
  /** Session bucket in minutes when the timeframe is built from `step` bars (1h, 4h); null = native. */
  bucket: number | null;
  lookbackDays: number;
};

/** `1h` and `4h` come from 30-minute bars: Alpaca 1Hour/4Hour bars are UTC-aligned and straddle the 09:30 open. */
export const INTRADAY_PLAN: Record<IntradayTf, IntradayPlan> = {
  "5m": { alpaca: "5Min", yahoo: "5m", step: 5, bucket: null, lookbackDays: 20 },
  "15m": { alpaca: "15Min", yahoo: "15m", step: 15, bucket: null, lookbackDays: 45 },
  "1h": { alpaca: "30Min", yahoo: "30m", step: 30, bucket: 60, lookbackDays: 150 },
  "4h": { alpaca: "30Min", yahoo: "30m", step: 30, bucket: 240, lookbackDays: 400 },
};

/** Yahoo serves sub-hour intraday intervals for the last 60 days only. */
export const YAHOO_MAX_LOOKBACK_DAYS = 59;

export const isoSecond = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");

/** End of an Alpaca SIP request: now minus 16 minutes, truncated to the minute. */
export function alpacaEnd(nowMs: number): string {
  return isoSecond(Math.floor((nowMs - (ALPACA_DELAY_MINUTES + 1) * 60_000) / 60_000) * 60_000);
}

/** `adjustment=split` is mandatory (same operating price as `prices_daily`, DATA §5.6) and `feed=sip`, never IEX (ADR-0002 §2.1). */
export function alpacaBarsUrl(p: { symbol: string; timeframe: string; start: string; end: string; pageToken?: string | null }): string {
  const q = new URLSearchParams({ symbols: p.symbol, timeframe: p.timeframe, start: p.start, end: p.end, feed: "sip", adjustment: "split", limit: "10000" });
  if (p.pageToken) q.set("page_token", p.pageToken);
  return `https://data.alpaca.markets/v2/stocks/bars?${q}`;
}

/** Yahoo uses a dash for share classes (BRK-B); the app's canonical form has a dot. */
export const yahooSymbol = (symbol: string) => symbol.replace(".", "-");

export function yahooIntradayUrl(p: { symbol: string; interval: "5m" | "15m" | "30m"; fromMs: number; toMs: number; ext: boolean }): string {
  const q = new URLSearchParams({
    period1: String(Math.floor(p.fromMs / 1000)),
    period2: String(Math.floor(p.toMs / 1000)),
    interval: p.interval,
    includePrePost: p.ext ? "true" : "false",
  });
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(p.symbol))}?${q}`;
}

// ---- request validation (allow-lists, never forwarded raw) ----

const SYMBOL = /^[A-Z]{1,5}([.-][A-Z])?$/;
const CRYPTO_SUFFIX = /(USDT|USDC|BUSD)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type ChartQuery = { symbol: string; tf: RouteTf; ext: boolean; since: string };
export type ParsedQuery = { ok: true; query: ChartQuery } | { ok: false; error: string };

export function parseChartQuery(sp: URLSearchParams): ParsedQuery {
  const raw = (sp.get("symbol") ?? "").trim().toUpperCase();
  if (CRYPTO_SUFFIX.test(raw)) return { ok: false, error: "Los símbolos de cripto se piden desde el navegador (Binance/Coinbase), no desde esta ruta" };
  const macro = isMacroSymbol(raw);
  if (!macro && !SYMBOL.test(raw)) return { ok: false, error: "Símbolo no válido" };
  const symbol = macro ? raw : raw.replace("-", ".");
  const tf = sp.get("tf") ?? "";
  if (!["5m", "15m", "1h", "4h", "1d"].includes(tf)) return { ok: false, error: "Temporalidad no válida (5m, 15m, 1h, 4h, 1d)" };
  if (macro && tf !== "1d") return { ok: false, error: "Los índices, tipos, materias primas y divisas solo tienen velas diarias o superiores" };
  const since = sp.get("since") ?? ALPACA_HISTORY_START;
  if (!DAY.test(since) || Number.isNaN(Date.parse(`${since}T00:00:00Z`))) return { ok: false, error: "Fecha `since` no válida (AAAA-MM-DD)" };
  return { ok: true, query: { symbol, tf: tf as RouteTf, ext: sp.get("ext") === "1", since: since < ALPACA_HISTORY_START ? ALPACA_HISTORY_START : since } };
}

// ---- source label for the badge ----

export function sourceLabel(source: "alpaca" | "yahoo"): { delayMinutes: number; label: string } {
  return source === "alpaca" ? { delayMinutes: ALPACA_DELAY_MINUTES, label: "Alpaca SIP · −15 min" } : { delayMinutes: 0, label: "Yahoo · casi real" };
}
