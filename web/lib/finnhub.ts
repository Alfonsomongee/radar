import "server-only";
import type { InsiderTx } from "@/lib/insiders";

// Finnhub (DATA §1, free plan): /company-news and /stock/insider-transactions for
// /ticker (V1, informative). Server only; cached for an hour. No key -> empty lists.

export type News = { datetime: number; headline: string; source: string; summary: string; url: string };

const BASE = "https://finnhub.io/api/v1";

async function get<T>(path: string, params: Record<string, string>, fallback: T): Promise<T> {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) return fallback;
  const q = new URLSearchParams({ ...params, token: key });
  try {
    const r = await fetch(`${BASE}/${path}?${q}`, { next: { revalidate: 3600 } });
    if (!r.ok) return fallback;
    return (await r.json()) as T;
  } catch {
    return fallback;
  }
}

/** Finnhub takes the dot form (BRK.B), as the radar (normalize/symbols.py). */
const fh = (symbol: string) => symbol;

export async function companyNews(symbol: string, from: string, to: string): Promise<News[]> {
  const r = await get<News[]>("company-news", { symbol: fh(symbol), from, to }, []);
  return Array.isArray(r) ? r.slice(0, 20) : [];
}

export async function insiderTransactions(symbol: string, from: string, to: string): Promise<InsiderTx[]> {
  const r = await get<{ data?: InsiderTx[] }>("stock/insider-transactions", { symbol: fh(symbol), from, to }, {});
  return Array.isArray(r.data) ? r.data : [];
}
