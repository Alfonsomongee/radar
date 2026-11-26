import type { StockSource } from "./types";

// Optional environment (ADR-0018 §11). Pure: callers pass `process.env`.
export type ChartConfig = { source: StockSource; ttlSeconds: number };

export function parseChartConfig(env: Record<string, string | undefined>): ChartConfig {
  const raw = (env.CHART_INTRADAY_SOURCE ?? "").trim().toLowerCase();
  const n = Number(env.CHART_CACHE_TTL_SECONDS);
  const ttl = Number.isFinite(n) && n > 0 ? n : 120;
  return { source: raw === "yahoo" ? "yahoo" : "alpaca", ttlSeconds: Math.min(300, Math.max(60, Math.round(ttl))) };
}
