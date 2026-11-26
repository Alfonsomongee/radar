import "server-only";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { TargetRow } from "./targets";
import type { Account, Instrument, PricePoint, TransferLink, Tx } from "./types";

// Reads of the wealth module (RLS: allowlisted user only). Every numeric column is cast to text so
// quantities and amounts reach the engine as exact decimal strings, never as JS floats.

async function db() {
  await requireUser();
  return createClient();
}

function rows<T>(r: { data: unknown; error: { message: string } | null }): T[] {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as T[];
}

const TX_COLS =
  "id,account_id,type,occurred_at,occurred_tz,instrument_id,quantity::text,price::text,price_ccy,counter_instrument_id," +
  "counter_quantity::text,fee::text,fee_instrument_id,withholding_eur::text,fx_eur::text,value_eur::text,value_source," +
  "source,source_id,status,review_reason,adjust_reason,notes,created_at";

export async function accounts(): Promise<Account[]> {
  const s = await db();
  return rows<Account>(await s.from("pf_accounts").select("*").order("entity").order("name"));
}

export type InstrumentRow = Instrument & { price_symbol: string | null };

export async function instruments(): Promise<InstrumentRow[]> {
  const s = await db();
  return rows<InstrumentRow>(await s.from("pf_instruments").select("*").order("kind").order("name"));
}

/** S&P 500 universe fed by the radar: symbol and name, to search for a share to buy. */
export async function universe(): Promise<{ symbol: string; name: string | null }[]> {
  const s = await db();
  return rows<{ symbol: string; name: string | null }>(await s.from("tickers").select("symbol,name").order("symbol").limit(1000));
}

export async function transactions(filter: { instrumentId?: string; accountId?: string } = {}): Promise<Tx[]> {
  const s = await db();
  const out: Tx[] = [];
  for (let page = 0; page < 20; page++) {
    let q = s.from("pf_transactions").select(TX_COLS).order("occurred_at").order("created_at").range(page * 1000, page * 1000 + 999);
    if (filter.accountId) q = q.eq("account_id", filter.accountId);
    const r = rows<Tx>(await q);
    out.push(...r);
    if (r.length < 1000) break;
  }
  return filter.instrumentId ? out.filter((t) => t.instrument_id === filter.instrumentId || t.counter_instrument_id === filter.instrumentId) : out;
}

export async function transferLinks(): Promise<TransferLink[]> {
  const s = await db();
  return rows<TransferLink>(await s.from("pf_transfer_links").select("id,kind,out_tx,in_tx,quantity_out::text,quantity_in::text,status"));
}

/** Prices of the last `days` days for every instrument (enough to find the latest of each). */
export async function recentPrices(days = 21): Promise<PricePoint[]> {
  const s = await db();
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  return rows<PricePoint>(await s.from("pf_prices").select("instrument_id,date,price::text,currency,source,is_stale").gte("date", from).order("date"));
}

export async function priceHistory(instrumentId: string): Promise<PricePoint[]> {
  const s = await db();
  const out: PricePoint[] = [];
  for (let page = 0; page < 5; page++) {
    const r = rows<PricePoint>(
      await s.from("pf_prices").select("instrument_id,date,price::text,currency,source,is_stale").eq("instrument_id", instrumentId).order("date").range(page * 1000, page * 1000 + 999),
    );
    out.push(...r);
    if (r.length < 1000) break;
  }
  return out;
}

export async function lastPriceFetch(): Promise<string | null> {
  const s = await db();
  const r = rows<{ fetched_at: string }>(await s.from("pf_prices").select("fetched_at").order("fetched_at", { ascending: false }).limit(1));
  return r[0]?.fetched_at ?? null;
}

/** Every stored price (ascending by date inside each instrument), paged past PostgREST's 1000-row cap. */
export async function allPrices(): Promise<PricePoint[]> {
  const s = await db();
  const out: PricePoint[] = [];
  for (let page = 0; page < 60; page++) {
    const r = rows<PricePoint>(
      await s.from("pf_prices").select("instrument_id,date,price::text,currency,source,is_stale").order("instrument_id").order("date").range(page * 1000, page * 1000 + 999),
    );
    out.push(...r);
    if (r.length < 1000) break;
  }
  return out;
}

export type SnapshotPoint = { date: string; value_eur: string; invested_eur: string; net_flow_eur: string };

/** The total-scope curve of `pf_snapshots`, oldest first. */
export async function totalSnapshots(): Promise<SnapshotPoint[]> {
  const s = await db();
  return rows<SnapshotPoint>(
    await s.from("pf_snapshots").select("date,value_eur::text,invested_eur::text,net_flow_eur::text").eq("scope", "total").order("date").limit(5000),
  );
}

export async function targets(): Promise<TargetRow[]> {
  const s = await db();
  return rows<TargetRow>(await s.from("pf_target_allocation").select("scope,scope_id,target_pct::text,valid_from").order("valid_from"));
}

/** Daily OHLCV of an S&P 500 company from the radar (`prices_daily`), ascending, paged past the 1000-row cap. */
export async function radarBars(symbol: string): Promise<{ date: string; open: number; high: number; low: number; close: number; volume: number }[]> {
  const s = await db();
  const out: { date: string; open: number; high: number; low: number; close: number; volume: number }[] = [];
  for (let page = 0; page < 10; page++) {
    const r = rows<{ date: string; open: number | null; high: number | null; low: number | null; close: number | null; volume: number | null }>(
      await s.from("prices_daily").select("date,open,high,low,close,volume").eq("symbol", symbol).order("date").range(page * 1000, page * 1000 + 999),
    );
    for (const b of r) if (b.close !== null && b.high !== null && b.low !== null) out.push({ date: b.date, open: Number(b.open ?? b.close), high: Number(b.high), low: Number(b.low), close: Number(b.close), volume: Number(b.volume ?? 0) });
    if (r.length < 1000) break;
  }
  return out;
}

export type AnalysisRow = {
  id: string;
  instrument_id: string;
  as_of: string;
  profile: "nucleo" | "radar" | "libre";
  verdict: string;
  score: number | null;
  rules_version: string;
  detail: Record<string, unknown>;
  created_at: string;
};

/** Stored analyses, newest first (insert-only table). */
export async function analyses(limit = 1000): Promise<AnalysisRow[]> {
  const s = await db();
  const out: AnalysisRow[] = [];
  for (let page = 0; page * 1000 < limit; page++) {
    const r = rows<AnalysisRow>(await s.from("pf_analyses").select("id,instrument_id,as_of,profile,verdict,score,rules_version,detail,created_at").order("created_at", { ascending: false }).range(page * 1000, page * 1000 + 999));
    out.push(...r);
    if (r.length < 1000) break;
  }
  return out;
}

/** Stored analyses of one instrument, newest first. */
export async function analysesFor(instrumentId: string, limit = 5): Promise<AnalysisRow[]> {
  const s = await db();
  return rows<AnalysisRow>(await s.from("pf_analyses").select("id,instrument_id,as_of,profile,verdict,score,rules_version,detail,created_at").eq("instrument_id", instrumentId).order("created_at", { ascending: false }).limit(limit));
}

export type PriceBar = { date: string; open: number; high: number; low: number; close: number; volume: number; hasOhlc: boolean };

/** Stored daily bars of one instrument. `hasOhlc` is false for rows that only have the close. */
export async function priceBars(instrumentId: string): Promise<PriceBar[]> {
  const s = await db();
  const out: PriceBar[] = [];
  for (let page = 0; page < 10; page++) {
    const r = rows<{ date: string; price: string; open: string | null; high: string | null; low: string | null; volume: string | null }>(
      await s.from("pf_prices").select("date,price::text,open::text,high::text,low::text,volume::text").eq("instrument_id", instrumentId).order("date").range(page * 1000, page * 1000 + 999),
    );
    for (const b of r) {
      const close = Number(b.price);
      const hasOhlc = b.open !== null && b.high !== null && b.low !== null;
      out.push({ date: b.date, open: hasOhlc ? Number(b.open) : close, high: hasOhlc ? Number(b.high) : close, low: hasOhlc ? Number(b.low) : close, close, volume: b.volume !== null ? Number(b.volume) : 0, hasOhlc });
    }
    if (r.length < 1000) break;
  }
  return out;
}

export type ExplanationRow = {
  id: string;
  analysis_id: string;
  model: string;
  prompt_version: string;
  report: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
};

export async function explanations(analysisIds: string[]): Promise<ExplanationRow[]> {
  if (!analysisIds.length) return [];
  const s = await db();
  const out: ExplanationRow[] = [];
  for (let i = 0; i < analysisIds.length; i += 100) {
    out.push(...rows<ExplanationRow>(await s.from("pf_analysis_explanations").select("id,analysis_id,model,prompt_version,report,error,created_at").in("analysis_id", analysisIds.slice(i, i + 100)).order("created_at", { ascending: false })));
  }
  return out;
}

export type StoredMetric = { scope: string; metric: string; date: string; value: number | null; text_value: string | null; source: string };

/** Metric rows of some scopes (instrument ids and/or 'mercado'), newest first. Empty if the table is not there yet. */
export async function metrics(scopes: string[], limit = 500): Promise<StoredMetric[]> {
  if (!scopes.length) return [];
  const s = await db();
  const r = await s.from("pf_metrics").select("scope,metric,date,value,text_value,source").in("scope", scopes).order("date", { ascending: false }).limit(limit);
  if (r.error) return []; // migration 20261113161854_pf_metrics not applied: the page works without metrics
  return (r.data as { scope: string; metric: string; date: string; value: string | number | null; text_value: string | null; source: string }[]).map((x) => ({ ...x, value: x.value === null ? null : Number(x.value) }));
}
