import "server-only";
import { COINMETRICS_METRICS } from "./external";

// Fetchers of the external metric sources (verified live from Spain on 2026-11-13; see
// docs/METRICAS_ACTIVOS.md). Honest user agent. A failure returns an error string, never throws.
const UA = "radar-sp500-personal/0.1 (personal portfolio tracker)";
export type Fetched = { ok: true; json: unknown } | { ok: false; error: string };

async function getJson(name: string, url: string): Promise<Fetched> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(25_000) });
    if (r.status !== 200) return { ok: false, error: `${name}: HTTP ${r.status}` };
    return { ok: true, json: await r.json() };
  } catch (e) {
    return { ok: false, error: `${name}: ${(e as Error).name}` };
  }
}

/** Coin Metrics community API (no key; only `community-api` answers without one). ~95 days of BTC and ETH. */
export function fetchCoinMetrics(today: string): Promise<Fetched> {
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - 100 * 86_400_000).toISOString().slice(0, 10);
  const q = new URLSearchParams({
    assets: "btc,eth",
    metrics: COINMETRICS_METRICS.join(","),
    frequency: "1d",
    start_time: start,
    page_size: "1000",
    ignore_unsupported_errors: "true",
  });
  return getJson("Coin Metrics", `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?${q}`);
}

/** alternative.me Crypto Fear & Greed (the source must be cited next to the value). */
export function fetchFearGreed(): Promise<Fetched> {
  return getJson("Miedo y codicia", "https://api.alternative.me/fng/?limit=2");
}
