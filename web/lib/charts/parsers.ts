import type { Bar } from "./types";

// Pure parsers of provider responses (recorded fixtures in ./fixtures). Invalid, non-positive or inconsistent
// candles are dropped, never repaired. Output is ascending by `t` with no duplicate `t`.

const ok = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const fin = (x: unknown): number | null => {
  const n = typeof x === "string" ? Number(x) : x;
  return ok(n) ? n : null;
};

function clean(bars: Bar[]): Bar[] {
  const byT = new Map<number, Bar>();
  for (const b of bars) {
    if (b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0 && b.v >= 0 && b.h >= b.l && b.h >= Math.max(b.o, b.c) - 1e-9 && b.l <= Math.min(b.o, b.c) + 1e-9) byT.set(b.t, b);
  }
  return [...byT.values()].sort((x, y) => x.t - y.t);
}

type AlpacaBar = { t?: string; o?: number; h?: number; l?: number; c?: number; v?: number };

/** Alpaca `/v2/stocks/bars`. `daily` bars are stamped 04:00/05:00Z (ET midnight): their `t` becomes UTC midnight of that date. */
export function parseAlpacaBars(json: unknown, symbol: string, kind: "intraday" | "daily"): Bar[] {
  const list = ((json as { bars?: Record<string, AlpacaBar[] | null> } | null)?.bars?.[symbol] ?? []) as AlpacaBar[];
  const out: Bar[] = [];
  for (const x of list) {
    const ms = typeof x.t === "string" ? Date.parse(x.t) : NaN;
    const [o, h, l, c, v] = [fin(x.o), fin(x.h), fin(x.l), fin(x.c), fin(x.v)];
    if (!Number.isFinite(ms) || o === null || h === null || l === null || c === null || v === null) continue;
    const t = kindT(kind, x.t as string, ms);
    out.push({ t, o, h, l, c, v });
  }
  return clean(out);
}

const kindT = (kind: "intraday" | "daily", iso: string, ms: number) => (kind === "daily" ? Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 1000 : ms / 1000);

export const alpacaNextPageToken = (json: unknown): string | null => (json as { next_page_token?: string | null } | null)?.next_page_token ?? null;

/** Yahoo `v8/finance/chart` intraday. Timestamps are floored to the interval grid (the open candle is stamped with the quote time). */
export function parseYahooIntraday(json: unknown, intervalMinutes: number): Bar[] {
  const r = (json as { chart?: { result?: { timestamp?: number[]; indicators?: { quote?: Record<string, (number | null)[]>[] } }[] | null } } | null)?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r?.timestamp || !q) return [];
  const step = intervalMinutes * 60;
  const out: Bar[] = [];
  r.timestamp.forEach((ts, i) => {
    const [o, h, l, c] = [fin(q.open?.[i]), fin(q.high?.[i]), fin(q.low?.[i]), fin(q.close?.[i])];
    if (!ok(ts) || o === null || h === null || l === null || c === null) return;
    out.push({ t: Math.floor(ts / step) * step, o, h, l, c, v: fin(q.volume?.[i]) ?? 0 });
  });
  return clean(out);
}

/** Yahoo `v8/finance/chart` DAILY candles (indices, futures, yields). Each candle is stamped at UTC midnight of its EXCHANGE date (`timestamp + meta.gmtoffset`), like the
 * Alpaca daily bars. Days without prices (holidays come as nulls) are dropped; volume is 0 for instruments that have none (VIX, yields). */
export function parseYahooDaily(json: unknown): Bar[] {
  const r = (json as { chart?: { result?: { meta?: { gmtoffset?: number }; timestamp?: number[]; indicators?: { quote?: Record<string, (number | null)[]>[] } }[] | null } } | null)?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r?.timestamp || !q) return [];
  const off = ok(r.meta?.gmtoffset) ? r.meta.gmtoffset : 0;
  const out: Bar[] = [];
  r.timestamp.forEach((ts, i) => {
    const [o, h, l, c] = [fin(q.open?.[i]), fin(q.high?.[i]), fin(q.low?.[i]), fin(q.close?.[i])];
    if (!ok(ts) || o === null || h === null || l === null || c === null) return;
    out.push({ t: Math.floor((ts + off) / 86_400) * 86_400, o, h, l, c, v: fin(q.volume?.[i]) ?? 0 });
  });
  return clean(out);
}

/** Binance klines: `[openTime ms, o, h, l, c, volume, closeTime, quoteVolume, trades, takerBuyBase, takerBuyQuote, ignore]` (strings). */
export function parseBinanceKlines(json: unknown): Bar[] {
  if (!Array.isArray(json)) return [];
  const out: Bar[] = [];
  for (const k of json as unknown[][]) {
    if (!Array.isArray(k)) continue;
    const [ms, o, h, l, c, v, tb] = [fin(k[0]), fin(k[1]), fin(k[2]), fin(k[3]), fin(k[4]), fin(k[5]), fin(k[9])];
    if (ms === null || o === null || h === null || l === null || c === null || v === null) continue;
    out.push({ t: ms / 1000, o, h, l, c, v, ...(tb === null ? {} : { tb }) });
  }
  return clean(out);
}

/** Coinbase Exchange candles: `[time s, low, high, open, close, volume]`, newest first. */
export function parseCoinbaseCandles(json: unknown): Bar[] {
  if (!Array.isArray(json)) return [];
  const out: Bar[] = [];
  for (const k of json as unknown[][]) {
    if (!Array.isArray(k)) continue;
    const [t, l, h, o, c, v] = [fin(k[0]), fin(k[1]), fin(k[2]), fin(k[3]), fin(k[4]), fin(k[5])];
    if (t === null || l === null || h === null || o === null || c === null || v === null) continue;
    out.push({ t, o, h, l, c, v });
  }
  return clean(out);
}
