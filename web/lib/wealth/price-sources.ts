import "server-only";
import {
  coingeckoHistoryLimited,
  type DailyPrice,
  parseAlpacaBars,
  parseCoingeckoChart,
  parseCoingeckoSimple,
  parseEcbCsv,
  parseYahooChart,
} from "./price-parsers";

// Fetchers of the price sources verified by `radar probe-portfolio` (ADR-0006, 2026-11-13).
// Server only. Honest user agent (no spoofing). A failure returns an error string, never throws,
// so one broken source does not stop the others.

const UA = "radar-sp500-personal/0.1 (personal portfolio tracker)";
export type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown }> {
  const r = await fetch(url, { headers: { "User-Agent": UA, ...headers }, cache: "no-store", signal: AbortSignal.timeout(25_000) });
  const text = await r.text();
  try {
    return { status: r.status, json: JSON.parse(text) };
  } catch {
    return { status: r.status, json: null };
  }
}

/** Yahoo Finance fund/crypto quote (unofficial, PROVISIONAL). `range` like 1mo, 2y, 5y. */
export async function fetchYahoo(symbol: string, range: string): Promise<Fetched<{ prices: DailyPrice[]; currency: string }>> {
  try {
    const { status, json } = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`);
    const p = parseYahooChart(json);
    if (status !== 200 || !p.prices.length) return { ok: false, error: `Yahoo ${symbol}: HTTP ${status}, sin datos` };
    return { ok: true, data: { prices: p.prices, currency: p.currency ?? "EUR" } };
  } catch (e) {
    return { ok: false, error: `Yahoo ${symbol}: ${(e as Error).name}` };
  }
}

/** Alpaca daily bars (feed=sip, split-adjusted), USD. Needs ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY. */
export async function fetchAlpaca(symbols: string[], start: string): Promise<Fetched<Record<string, DailyPrice[]>>> {
  const id = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  if (!id || !secret) return { ok: false, error: "Alpaca: faltan ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY en el servidor" };
  try {
    // The limit counts bars across ALL symbols, so several shares need paging (next_page_token).
    const out: Record<string, DailyPrice[]> = {};
    let token: string | null = null;
    for (let page = 0; page < 20; page++) {
      // Split-adjusted (Alpaca defaults to raw): a split must not look like a -90 % crash in the risk metrics.
      const q = new URLSearchParams({ symbols: symbols.join(","), timeframe: "1Day", start, feed: "sip", adjustment: "split", limit: "10000" });
      if (token) q.set("page_token", token);
      const { status, json } = await getJson(`https://data.alpaca.markets/v2/stocks/bars?${q}`, { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret });
      if (status !== 200) return { ok: false, error: `Alpaca: HTTP ${status}` };
      for (const [sym, list] of Object.entries(parseAlpacaBars(json))) out[sym] = [...(out[sym] ?? []), ...list];
      token = (json as { next_page_token?: string | null } | null)?.next_page_token ?? null;
      if (!token) break;
    }
    return { ok: true, data: out };
  } catch (e) {
    return { ok: false, error: `Alpaca: ${(e as Error).name}` };
  }
}

/** CoinGecko public API (no key): current EUR price of several coins. */
export async function fetchCoingeckoNow(ids: string[]): Promise<Fetched<Record<string, string>>> {
  try {
    const { status, json } = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(",")}&vs_currencies=eur`);
    if (status !== 200) return { ok: false, error: `CoinGecko: HTTP ${status}` };
    return { ok: true, data: parseCoingeckoSimple(json) };
  } catch (e) {
    return { ok: false, error: `CoinGecko: ${(e as Error).name}` };
  }
}

/** CoinGecko daily EUR history; the public API only serves the last 365 days. */
export async function fetchCoingeckoHistory(id: string, days = 365): Promise<Fetched<DailyPrice[]>> {
  try {
    const { status, json } = await getJson(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=eur&days=${days}&interval=daily`);
    if (coingeckoHistoryLimited(json)) return { ok: false, error: `CoinGecko ${id}: la API pública limita la historia a 365 días` };
    if (status !== 200) return { ok: false, error: `CoinGecko ${id}: HTTP ${status}` };
    return { ok: true, data: parseCoingeckoChart(json) };
  } catch (e) {
    return { ok: false, error: `CoinGecko ${id}: ${(e as Error).name}` };
  }
}

/** ECB reference EURUSD (USD per EUR). */
export async function fetchEcbEurusd(start: string): Promise<Fetched<DailyPrice[]>> {
  try {
    const r = await fetch(`https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=${start}&format=csvdata`, {
      headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(25_000),
    });
    const prices = r.ok ? parseEcbCsv(await r.text()) : [];
    return prices.length ? { ok: true, data: prices } : { ok: false, error: `BCE: HTTP ${r.status}, sin datos` };
  } catch (e) {
    return { ok: false, error: `BCE: ${(e as Error).name}` };
  }
}
