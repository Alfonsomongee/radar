// Pure parsers of the price sources verified by `radar probe-portfolio` (ADR-0006). No network here:
// the fetchers live in price-sources.ts. Prices stay strings (no float rounding of 18-decimal data).

// open/high/low/volume are present only when the source gives them (Yahoo crypto, Alpaca); price is the close.
export type DailyPrice = { date: string; price: string; open?: string; high?: string; low?: string; volume?: string };

const num = (x: unknown): string | undefined => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? String(x) : undefined);

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Yahoo Finance chart (unofficial JSON): daily closes, empty points skipped, UTC dates. */
export function parseYahooChart(json: unknown): { prices: DailyPrice[]; currency: string | null } {
  const res = (json as { chart?: { result?: unknown[] | null } })?.chart?.result;
  const r = res?.[0] as
    | { timestamp?: number[]; indicators?: { quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[] }; meta?: { currency?: string } }
    | undefined;
  if (!r) return { prices: [], currency: null };
  const q = r.indicators?.quote?.[0];
  const close = q?.close ?? [];
  const prices: DailyPrice[] = [];
  (r.timestamp ?? []).forEach((t, i) => {
    const c = close[i];
    if (c !== null && c !== undefined && Number.isFinite(c) && c > 0) {
      const p: DailyPrice = { date: isoDay(t * 1000), price: String(c) };
      const o = num(q?.open?.[i]), h = num(q?.high?.[i]), l = num(q?.low?.[i]), v = num(q?.volume?.[i]);
      if (o !== undefined && h !== undefined && l !== undefined) Object.assign(p, { open: o, high: h, low: l });
      if (v !== undefined) p.volume = v;
      prices.push(p);
    }
  });
  return { prices, currency: r.meta?.currency ?? null };
}

/** CoinGecko /simple/price?vs_currencies=eur -> price per coingecko id. */
export function parseCoingeckoSimple(json: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, v] of Object.entries((json ?? {}) as Record<string, { eur?: number }>)) {
    if (typeof v?.eur === "number" && v.eur > 0) out[id] = String(v.eur);
  }
  return out;
}

/** CoinGecko /coins/{id}/market_chart (prices: [[ms, price], ...]) -> last price of each UTC day. */
export function parseCoingeckoChart(json: unknown): DailyPrice[] {
  const pts = ((json as { prices?: [number, number][] })?.prices ?? []).filter(([, p]) => typeof p === "number" && p > 0);
  const byDay = new Map<string, string>();
  for (const [ms, p] of pts.sort((a, b) => a[0] - b[0])) byDay.set(isoDay(ms), String(p));
  return [...byDay.entries()].map(([date, price]) => ({ date, price }));
}

/** CoinGecko public API answers error_code 10012 beyond 365 days of history. */
export function coingeckoHistoryLimited(json: unknown): boolean {
  return (json as { error?: { status?: { error_code?: number } } })?.error?.status?.error_code === 10012;
}

/** Alpaca /v2/stocks/bars -> daily closes per symbol (USD). */
export function parseAlpacaBars(json: unknown): Record<string, DailyPrice[]> {
  type Bar = { t: string; o?: number; h?: number; l?: number; c: number; v?: number };
  const bars = ((json as { bars?: Record<string, Bar[]> })?.bars ?? {}) as Record<string, Bar[]>;
  const out: Record<string, DailyPrice[]> = {};
  for (const [sym, list] of Object.entries(bars)) {
    out[sym] = list.filter((b) => b.c > 0).map((b) => {
      const p: DailyPrice = { date: b.t.slice(0, 10), price: String(b.c) };
      const o = num(b.o), h = num(b.h), l = num(b.l), v = num(b.v);
      if (o !== undefined && h !== undefined && l !== undefined) Object.assign(p, { open: o, high: h, low: l });
      if (v !== undefined) p.volume = v;
      return p;
    });
  }
  return out;
}

/** ECB SDMX csvdata for EXR/D.USD.EUR.SP00.A: USD per EUR by TIME_PERIOD. */
export function parseEcbCsv(text: string): DailyPrice[] {
  const lines = text.trim().split(/\r?\n/);
  const head = (lines[0] ?? "").split(",");
  const t = head.indexOf("TIME_PERIOD");
  const v = head.indexOf("OBS_VALUE");
  if (t < 0 || v < 0) return [];
  return lines
    .slice(1)
    .map((l) => l.split(","))
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c[t] ?? "") && Number(c[v]) > 0)
    .map((c) => ({ date: c[t] as string, price: c[v] as string }));
}
