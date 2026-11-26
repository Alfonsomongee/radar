import "server-only";
import { aggregateSession, filterSession } from "./aggregate";
import { createTtlCache } from "./cache";
import { parseChartConfig } from "./config";
import { isMacroSymbol, MACRO_HISTORY_START, yahooDailyUrl } from "./macro";
import { alpacaNextPageToken, parseAlpacaBars, parseYahooDaily, parseYahooIntraday } from "./parsers";
import { ALPACA_HISTORY_START, alpacaBarsUrl, alpacaEnd, INTRADAY_PLAN, isoSecond, sourceLabel, YAHOO_MAX_LOOKBACK_DAYS, yahooIntradayUrl } from "./providers";
import type { Bar, ChartPayload, IntradayTf, StockSource } from "./types";

// Server-side fetchers of stock candles (Alpaca by default, Yahoo optional). Read-only: nothing is written anywhere (ADR-0018 §9).
// Errors carry a Spanish message and a status for the route; provider URLs and keys never reach the response.

const UA = "radar-sp500-personal/0.1 (personal chart module)";
const DAY_MS = 86_400_000;

export class ChartDataError extends Error {
  readonly status: 400 | 502 | 503;
  constructor(message: string, status: 400 | 502 | 503) {
    super(message);
    this.status = status;
  }
}

type Fetch = typeof fetch;

async function getJson(fetchImpl: Fetch, url: string, headers: Record<string, string>): Promise<{ status: number; json: unknown }> {
  const r = await fetchImpl(url, { headers: { "User-Agent": UA, ...headers }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  try {
    return { status: r.status, json: JSON.parse(text) };
  } catch {
    return { status: r.status, json: null };
  }
}

export async function fetchAlpaca(p: { symbol: string; timeframe: string; start: string; end: string; kind: "intraday" | "daily" }, fetchImpl: Fetch = fetch): Promise<Bar[]> {
  const id = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  if (!id || !secret) throw new ChartDataError("Faltan ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY en el servidor", 503);
  const out: Bar[] = [];
  let token: string | null = null;
  for (let page = 0; page < 10; page++) {
    const { status, json } = await getJson(fetchImpl, alpacaBarsUrl({ ...p, pageToken: token }), { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret });
    if (status !== 200) throw new ChartDataError(`Alpaca respondió HTTP ${status}`, 502);
    out.push(...parseAlpacaBars(json, p.symbol, p.kind));
    token = alpacaNextPageToken(json);
    if (!token) break;
  }
  return out;
}

export async function fetchYahooIntraday(p: { symbol: string; interval: "5m" | "15m" | "30m"; step: number; days: number; ext: boolean; nowMs: number }, fetchImpl: Fetch = fetch): Promise<Bar[]> {
  const days = Math.min(p.days, YAHOO_MAX_LOOKBACK_DAYS);
  const { status, json } = await getJson(fetchImpl, yahooIntradayUrl({ symbol: p.symbol, interval: p.interval, fromMs: p.nowMs - days * DAY_MS, toMs: p.nowMs, ext: p.ext }), {});
  const bars = parseYahooIntraday(json, p.step);
  if (status !== 200 || bars.length === 0) throw new ChartDataError(`Yahoo respondió HTTP ${status} sin datos`, 502);
  return bars;
}

/** Intraday candles of a stock: native (5m, 15m) or built from 30-minute bars (1h, 4h). `ext` keeps pre/post-market. */
export async function getIntraday(p: { symbol: string; tf: IntradayTf; ext: boolean; source: StockSource; nowMs: number }, fetchImpl: Fetch = fetch): Promise<ChartPayload> {
  const plan = INTRADAY_PLAN[p.tf];
  const raw =
    p.source === "alpaca"
      ? await fetchAlpaca({ symbol: p.symbol, timeframe: plan.alpaca, start: isoSecond(p.nowMs - plan.lookbackDays * DAY_MS), end: alpacaEnd(p.nowMs), kind: "intraday" }, fetchImpl)
      : await fetchYahooIntraday({ symbol: p.symbol, interval: plan.yahoo, step: plan.step, days: plan.lookbackDays, ext: p.ext, nowMs: p.nowMs }, fetchImpl);
  const bars = plan.bucket ? aggregateSession(raw, plan.bucket, p.ext) : filterSession(raw, p.ext);
  return { symbol: p.symbol, tf: p.tf, ext: p.ext, source: p.source, ...sourceLabel(p.source), fetchedAt: new Date(p.nowMs).toISOString(), bars };
}

/** Alpaca daily bars (split-adjusted) from `since`, including the partial candle of the current session. Always Alpaca: it is the
 * source `prices_daily` is reconciled against. */
export async function getDaily(p: { symbol: string; since: string; nowMs: number }, fetchImpl: Fetch = fetch): Promise<ChartPayload> {
  const bars = await fetchAlpaca({ symbol: p.symbol, timeframe: "1Day", start: `${p.since}T00:00:00Z`, end: alpacaEnd(p.nowMs), kind: "daily" }, fetchImpl);
  return { symbol: p.symbol, tf: "1d", ext: false, source: "alpaca", ...sourceLabel("alpaca"), fetchedAt: new Date(p.nowMs).toISOString(), bars };
}

/** Daily candles of a macro series (index, VIX, yield, futures) from Yahoo, from `since`. The ticker never comes from the request: it is looked up in the catalogue. */
export async function getMacroDaily(p: { symbol: string; since: string; nowMs: number }, fetchImpl: Fetch = fetch): Promise<ChartPayload> {
  const url = yahooDailyUrl(p.symbol, Date.parse(`${p.since < MACRO_HISTORY_START ? MACRO_HISTORY_START : p.since}T00:00:00Z`), p.nowMs + DAY_MS);
  if (!url) throw new ChartDataError("Serie macro desconocida", 400);
  const { status, json } = await getJson(fetchImpl, url, {});
  const bars = parseYahooDaily(json);
  if (status !== 200 || bars.length === 0) throw new ChartDataError(`Yahoo respondió HTTP ${status} sin datos`, 502);
  return { symbol: p.symbol, tf: "1d", ext: false, source: "yahoo", delayMinutes: 0, label: "Yahoo Finance · velas diarias", fetchedAt: new Date(p.nowMs).toISOString(), bars };
}

const config = parseChartConfig(process.env);
const cache = createTtlCache<ChartPayload>(config.ttlSeconds * 1000);

/** Cached entry point of the Route Handler: one provider call per `(source, symbol, tf, ext, since)` per TTL (60-300 s). */
export async function getChartPayload(q: { symbol: string; tf: IntradayTf | "1d"; ext: boolean; since: string }, nowMs = Date.now()): Promise<{ payload: ChartPayload; cached: boolean }> {
  if (isMacroSymbol(q.symbol)) {
    if (q.tf !== "1d") throw new ChartDataError("Las series macro solo tienen velas diarias o superiores", 400);
    const key = ["macro", q.symbol, q.since].join("|");
    const { value, hit } = await cache.get(key, () => getMacroDaily({ symbol: q.symbol, since: q.since, nowMs }));
    return { payload: value, cached: hit };
  }
  const source = config.source;
  const since = q.tf === "1d" ? q.since : ALPACA_HISTORY_START;
  const key = [source, q.symbol, q.tf, q.ext ? 1 : 0, since].join("|");
  const { value, hit } = await cache.get(key, () => (q.tf === "1d" ? getDaily({ symbol: q.symbol, since, nowMs }) : getIntraday({ symbol: q.symbol, tf: q.tf, ext: q.ext, source, nowMs })));
  return { payload: value, cached: hit };
}
