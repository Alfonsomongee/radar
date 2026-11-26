// Parsers and derived values of the free external metric sources verified on 2026-11-13
// (docs/METRICAS_ACTIVOS.md): Coin Metrics community API and the alternative.me Fear & Greed index.
// Pure: no network. The fetchers live in ./fetch.ts. Context only: no analyzer rule reads them.

export type MetricRow = { scope: string; metric: string; date: string; value: number | null; text_value?: string | null; source: string };

export const COINMETRICS_SOURCE = "Coin Metrics Community (CC BY-NC 4.0)";
export const FNG_SOURCE = "alternative.me Crypto Fear & Greed Index";
export const COINMETRICS_METRICS = ["PriceUSD", "CapMVRVCur", "AdrActCnt", "FlowInExUSD", "HashRate"] as const;

type CmRow = { asset: string; date: string; v: Record<string, number | null> };

const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};

/** `GET /v4/timeseries/asset-metrics` response -> one row per asset and day, ascending by date. */
export function parseCoinMetrics(json: unknown): CmRow[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: CmRow[] = [];
  for (const r of data as Record<string, unknown>[]) {
    if (typeof r.asset !== "string" || typeof r.time !== "string") continue;
    const v: Record<string, number | null> = {};
    for (const m of COINMETRICS_METRICS) v[m] = num(r[m]);
    out.push({ asset: r.asset, date: r.time.slice(0, 10), v });
  }
  return out.sort((a, b) => a.asset.localeCompare(b.asset) || a.date.localeCompare(b.date));
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const lastN = (rows: CmRow[], key: string, n: number) =>
  rows
    .slice(-n)
    .map((r) => r.v[key])
    .filter((x): x is number => x !== null);

/**
 * Derived on-chain context for one asset (`btc` or `eth`), dated with its last day of data.
 * - mvrv: market value / realized value (latest day).
 * - realized_price_usd: PriceUSD / MVRV (CapRealUSD is not free; this is the same quantity).
 * - active_addresses_7d and its change against the 90-day average (needs >= 60 days).
 * - exchange_inflow_usd_7d and its change against the 90-day average.
 * - hash_ribbon (btc): SMA30 / SMA60 of the hash rate; < 1 means miners are capitulating.
 */
export function deriveOnChain(rows: CmRow[], asset: string, scope: string): MetricRow[] {
  const rs = rows.filter((r) => r.asset === asset);
  const last = rs[rs.length - 1];
  if (!last) return [];
  const date = last.date;
  const row = (metric: string, value: number | null): MetricRow => ({ scope, metric, date, value: value === null ? null : Math.round(value * 1e4) / 1e4, source: COINMETRICS_SOURCE });
  const out: MetricRow[] = [];
  const mvrv = last.v.CapMVRVCur ?? null;
  const px = last.v.PriceUSD ?? null;
  out.push(row("mvrv", mvrv));
  out.push(row("realized_price_usd", mvrv && px ? px / mvrv : null));
  out.push(row("price_usd", px));

  const vsAvg = (key: string): number | null => {
    if (rs.length < 60) return null;
    const a7 = mean(lastN(rs, key, 7));
    const a90 = mean(lastN(rs, key, 90));
    return a7 !== null && a90 ? (a7 / a90 - 1) * 100 : null;
  };
  out.push(row("active_addresses_7d", mean(lastN(rs, "AdrActCnt", 7))));
  out.push(row("active_addresses_vs_90d_pct", vsAvg("AdrActCnt")));
  const inflow = lastN(rs, "FlowInExUSD", 7);
  out.push(row("exchange_inflow_usd_7d", inflow.length ? inflow.reduce((s, x) => s + x, 0) : null));
  out.push(row("exchange_inflow_vs_90d_pct", vsAvg("FlowInExUSD")));
  if (asset === "btc") {
    const h30 = lastN(rs, "HashRate", 30);
    const h60 = lastN(rs, "HashRate", 60);
    const ribbon = h30.length === 30 && h60.length === 60 ? (mean(h30) ?? 0) / (mean(h60) ?? 1) : null;
    out.push(row("hash_ribbon", ribbon));
  }
  return out;
}

/** `GET https://api.alternative.me/fng/` -> today's value (0-100) and its label, scope `mercado`. */
export function parseFearGreed(json: unknown): MetricRow | null {
  const d = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(d) || !d.length) return null;
  const r = d[0] as { value?: unknown; value_classification?: unknown; timestamp?: unknown };
  const v = num(r.value);
  const ts = num(r.timestamp);
  if (v === null || ts === null) return null;
  return {
    scope: "mercado",
    metric: "crypto_fear_greed",
    date: new Date(ts * 1000).toISOString().slice(0, 10),
    value: v,
    text_value: typeof r.value_classification === "string" ? r.value_classification : null,
    source: FNG_SOURCE,
  };
}
