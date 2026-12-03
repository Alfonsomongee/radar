import {
  binanceKlinesUrl,
  coinbaseCandlesUrl,
  coinbaseForTf,
  coinbaseGranularity,
  coinbaseProduct,
  coinbaseWindows,
  mergePages,
} from "../charts/crypto";
import { parseBinanceKlines, parseCoinbaseCandles } from "../charts/parsers";
import { type CryptoSymbol, isCryptoSymbol } from "../charts/symbols";
import type { Bar } from "../charts/types";
import { alertTimeframeToChartTf } from "./indicators-context";
import type { AlertTimeframe } from "./types";

// Prefer Binance's public vision mirror first because US cloud IPs (GitHub Actions / Vercel) receive HTTP 451 from api.binance.com.
const SERVER_BINANCE_BASES = ["https://data-api.binance.vision", "https://api.binance.com"] as const;

async function fetchJson(url: string, timeoutMs = 15_000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/json", "User-Agent": "radar-alerts/1.0" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBinanceJson(pathFactory: (base: string) => string): Promise<unknown> {
  let lastErr: unknown = null;
  for (const base of SERVER_BINANCE_BASES) {
    try {
      return await fetchJson(pathFactory(base));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error("No se pudo consultar Binance");
}

export async function fetchCryptoBars(symbol: CryptoSymbol, tf: AlertTimeframe, pages = 1): Promise<Bar[]> {
  const chartTf = alertTimeframeToChartTf(tf);
  const binTf = chartTf as "1d" | "1w" | "1M";
  const allPages: Bar[][] = [];
  let endTimeMs: number | undefined;

  for (let p = 0; p < pages; p++) {
    const raw = await fetchBinanceJson((base) => binanceKlinesUrl({ base, symbol, tf: binTf, limit: 1000, endTimeMs }));
    const parsed = parseBinanceKlines(raw);
    if (!parsed.length) break;
    allPages.push(parsed);
    const earliest = parsed[0];
    if (!earliest || parsed.length < 1000) break;
    endTimeMs = earliest.t * 1000 - 1;
  }
  return mergePages(allPages);
}

export async function fetchLiveCryptoPrice(symbol: CryptoSymbol): Promise<number | null> {
  const raw = (await fetchBinanceJson((base) => `${base}/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`)) as {
    price?: string;
  } | null;
  const n = Number(raw?.price);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function fetchCoinbaseBarsForTf(symbol: CryptoSymbol, tf: AlertTimeframe, lookbackDays = 400): Promise<Bar[]> {
  const chartTf = alertTimeframeToChartTf(tf);
  const gran = coinbaseGranularity(chartTf);
  const product = coinbaseProduct(symbol);
  const endSec = Math.floor(Date.now() / 1000);
  const fromSec = endSec - lookbackDays * 86_400;
  const windows = coinbaseWindows(fromSec, endSec, gran);

  const pages: Bar[][] = [];
  for (const w of windows) {
    try {
      const raw = await fetchJson(coinbaseCandlesUrl({ product, granularity: gran, startSec: w.startSec, endSec: w.endSec }));
      const parsed = parseCoinbaseCandles(raw);
      if (parsed.length) pages.push(parsed);
    } catch {
      // Partial Coinbase failures degrade gracefully: missing bars stay null in premiumIndex().
    }
  }
  const merged = mergePages(pages);
  return coinbaseForTf(merged, chartTf);
}

export type SymbolMarketBundle = {
  symbol: string;
  dailyBars: Bar[];
  barsByTf: Partial<Record<AlertTimeframe, Bar[]>>;
  coinbaseDaily: Bar[];
  livePrice: number | null;
};

/**
 * Fetches all market series needed to evaluate the requested timeframes for `symbol`
 * using only public market endpoints (no API keys required for crypto).
 */
export async function fetchMarketBundle(symbol: string, timeframes: readonly AlertTimeframe[]): Promise<SymbolMarketBundle> {
  const upper = symbol.toUpperCase();
  if (!isCryptoSymbol(upper)) {
    throw new Error(`Símbolo ${upper} aún no soportado en el evaluador automático sin credenciales (soportados: BTCUSDT, ETHUSDT).`);
  }

  const tfSet = new Set<AlertTimeframe>(timeframes);
  // Always load 1D bars (2 pages = ~2000 days) so ATR 1D, SMA200, Mayer Multiple, CVD, YZ, and intraday checks are always accurate.
  const [dailyBars, coinbaseDaily, livePrice, weeklyBars, monthlyBars] = await Promise.all([
    fetchCryptoBars(upper, "1D", 2),
    fetchCoinbaseBarsForTf(upper, "1D", 450),
    tfSet.has("intraday") ? fetchLiveCryptoPrice(upper).catch(() => null) : Promise.resolve(null),
    tfSet.has("1W") ? fetchCryptoBars(upper, "1W", 1) : Promise.resolve<Bar[]>([]),
    tfSet.has("1M") ? fetchCryptoBars(upper, "1M", 1) : Promise.resolve<Bar[]>([]),
  ]);

  const barsByTf: Partial<Record<AlertTimeframe, Bar[]>> = {
    "1D": dailyBars,
    intraday: dailyBars,
  };
  if (tfSet.has("1W")) barsByTf["1W"] = weeklyBars;
  if (tfSet.has("1M")) barsByTf["1M"] = monthlyBars;

  return {
    symbol: upper,
    dailyBars,
    barsByTf,
    coinbaseDaily,
    livePrice: livePrice ?? dailyBars.at(-1)?.c ?? null,
  };
}
