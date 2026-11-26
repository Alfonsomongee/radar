import { aggregateQuarterly, aggregateUtcBlocks } from "./aggregate";
import { parseBinanceKlines } from "./parsers";
import { COINBASE_PRODUCT, type CryptoSymbol } from "./symbols";
import { periodKey, type Tf } from "./timeframes";
import type { Bar } from "./types";

// Crypto data, requested by the BROWSER (public endpoints with open CORS; Binance answers 451 to US cloud IPs). Pure helpers only:
// URL construction, message parsing and alignment. The fetches and the WebSocket live in the client hook.

export const BINANCE_REST = ["https://api.binance.com", "https://data-api.binance.vision"] as const;
export const BINANCE_WS = "wss://stream.binance.com:9443/ws";
export const COINBASE_REST = "https://api.exchange.coinbase.com";

/** Binance has no 3M: it is built from 1M. */
export const BINANCE_INTERVAL: Record<"4h" | "1d" | "1w" | "1M" | "3M", string> = { "4h": "4h", "1d": "1d", "1w": "1w", "1M": "1M", "3M": "1M" };

export function binanceKlinesUrl(p: { base: string; symbol: CryptoSymbol; tf: keyof typeof BINANCE_INTERVAL; limit?: number; endTimeMs?: number }): string {
  const q = new URLSearchParams({ symbol: p.symbol, interval: BINANCE_INTERVAL[p.tf], limit: String(Math.min(1000, p.limit ?? 1000)) });
  if (p.endTimeMs !== undefined) q.set("endTime", String(p.endTimeMs));
  return `${p.base}/api/v3/klines?${q}`;
}

export const binanceWsUrl = (symbol: CryptoSymbol, tf: keyof typeof BINANCE_INTERVAL): string => `${BINANCE_WS}/${symbol.toLowerCase()}@kline_${BINANCE_INTERVAL[tf]}`;

/** Oldest-first bars of consecutive `endTime` pages (newest page fetched first): merges without duplicates. */
export function mergePages(pages: Bar[][]): Bar[] {
  const byT = new Map<number, Bar>();
  for (const page of pages) for (const b of page) byT.set(b.t, b);
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

/** Binance 3M = quarters of the monthly klines; other timeframes are native. */
export const cryptoView = (bars: Bar[], tf: Tf): Bar[] => (tf === "3M" ? aggregateQuarterly(bars) : bars);

type KlineEvent = { e?: string; k?: { t: number; o: string; h: string; l: string; c: string; v: string; V: string; x: boolean } };

/** One WebSocket `kline` message -> the (possibly still open) candle with its taker-buy volume (`V`). */
export function parseBinanceKlineEvent(raw: unknown): { bar: Bar; closed: boolean } | null {
  const k = (raw as KlineEvent | null)?.k;
  if (!k || (raw as KlineEvent).e !== "kline") return null;
  const bars = parseBinanceKlines([[k.t, k.o, k.h, k.l, k.c, k.v, 0, "0", 0, k.V]]);
  const bar = bars[0];
  return bar ? { bar, closed: k.x === true } : null;
}

/** Applies a live candle: replaces the last bar when it has the same open time, appends a newer one, ignores older ones. */
export function applyLiveBar(bars: Bar[], live: Bar): Bar[] {
  const last = bars[bars.length - 1];
  if (!last || live.t > last.t) return [...bars, live];
  if (live.t === last.t) return [...bars.slice(0, -1), live];
  return bars;
}

// ---- Coinbase (Premium Index) ----

export const coinbaseProduct = (symbol: CryptoSymbol): string => COINBASE_PRODUCT[symbol];
export const COINBASE_MAX_CANDLES = 300;

/** Coinbase serves 1h (3600 s, aggregated to 4h) and 1d (86400 s, aggregated to 1w/1M/3M); there is no native 4h. */
export const coinbaseGranularity = (tf: Tf): 3600 | 86400 => (tf === "4h" ? 3600 : 86400);

export function coinbaseCandlesUrl(p: { product: string; granularity: 3600 | 86400; startSec: number; endSec: number }): string {
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  return `${COINBASE_REST}/products/${p.product}/candles?granularity=${p.granularity}&start=${iso(p.startSec)}&end=${iso(p.endSec)}`;
}

/** Request windows of at most 300 candles each, newest first, covering [fromSec, toSec]. */
export function coinbaseWindows(fromSec: number, toSec: number, granularity: 3600 | 86400): { startSec: number; endSec: number }[] {
  const span = granularity * COINBASE_MAX_CANDLES;
  const out: { startSec: number; endSec: number }[] = [];
  for (let end = toSec; end > fromSec; end -= span) out.push({ startSec: Math.max(fromSec, end - span), endSec: end });
  return out;
}

/** Group bars into calendar periods keyed by their START (UTC): weekly (Monday), monthly and quarterly candles of the daily series. */
function byPeriodStart(daily: Bar[], tf: "1w" | "1M" | "3M"): Bar[] {
  const out: Bar[] = [];
  for (const b of [...daily].sort((x, y) => x.t - y.t)) {
    const key = periodKey(b.t, tf);
    const last = out[out.length - 1];
    if (!last || last.t !== key) out.push({ ...b, t: key });
    else {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    }
  }
  return out;
}

/** Coinbase candles shaped like the Binance ones of `tf`, so the premium can be computed period by period. */
export function coinbaseForTf(raw: Bar[], tf: Tf): Bar[] {
  if (tf === "4h") return aggregateUtcBlocks(raw, 4);
  if (tf === "1d") return raw;
  return byPeriodStart(raw, tf === "1w" ? "1w" : tf === "1M" ? "1M" : "3M");
}
