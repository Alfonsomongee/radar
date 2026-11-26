import "server-only";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { SignalEvent } from "@/lib/signals";
import { dedupeWatchlist } from "@/lib/watchlist-dedupe";

// Data Access Layer: every getter verifies the user first; RLS checks again in Postgres.

type Json = Record<string, unknown>;

export type Run = {
  id: string;
  kind: string;
  as_of: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  strategy_version: string | null;
  dq_report: Json | null;
};
export type Regime = {
  as_of: string;
  spy_close: number;
  spy_sma200: number | null;
  breadth: number | null;
  vix_ratio: number | null;
  state: string;
};
export type Signal = {
  id: string;
  run_id: string;
  symbol: string;
  strategy_version: string;
  as_of: string;
  regime_state: string;
  conditions: Record<string, { passed: boolean | null; value?: number | null; detail?: string | null }> | null;
  vetoes: string[] | null;
  blocked_by: string | null;
  score: number | null;
  score_breakdown: Json | null;
  sector: string | null;
  trigger_price: number;
  limit_price: number;
  stop0: number;
  r_usd: number;
  atr: number | null;
  eurusd: number | null;
  theo_shares: number | null;
  valid_until: string;
};
export type WatchItem = {
  symbol: string;
  as_of: string;
  conv_rank: number | null;
  missing_rules: string[] | null;
  distance: Record<string, { text?: string; value?: number | null; target?: unknown; distance?: number | null }> | null;
};
export type Score = {
  as_of: string;
  symbol: string;
  raw: Json | null;
  z: Record<string, number | null> | null;
  conviction: number | null;
  fundamental: number | null;
  conv_rank: number | null;
  fund_rank: number | null;
  mom_rank: number | null;
  eligible: boolean;
  eligibility: Record<string, { passed: boolean | null; detail?: string | null }> | null;
  funnel?: import("@/lib/funnel").Funnel | null; // ADR-0015, from 2026-11-16
  context?: import("@/lib/funnel").Context | null;
};
export type ShortInterest = { symbol: string; settlement_date: string; short_qty: number; avg_daily_volume: number | null; days_to_cover: number | null };
export type ForensicFlag = { symbol: string; kind: "material_weakness" | "going_concern" | "non_reliance"; phrase: string; accession_no: string; document: string; form: string | null; file_date: string | null; cik: string };
export type Outcome = {
  signal_id: string;
  horizon: number;
  ret_usd: number | null;
  ret_eur: number | null;
  spy_ret_usd: number | null;
  spy_ret_eur: number | null;
  sector_ret_usd: number | null;
  mfe_r: number | null;
  mae_r: number | null;
};
export type Ticker = { symbol: string; name: string | null; gics_sector: string | null; gics_industry: string | null };
export type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };
export type Position = {
  id: string;
  signal_id: string | null;
  symbol: string;
  opened_at: string;
  status: string;
  stop_current: number | null;
  notes: string | null;
};
export type Fill = {
  id: string;
  position_id: string;
  ts: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  fees: number;
  eurusd: number;
};
export type Earnings = { symbol: string; date: string; time: string | null };

async function db() {
  await requireUser();
  return createClient();
}

function rows<T>(r: { data: unknown; error: { message: string } | null }): T[] {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as T[];
}

export async function latestRuns(limit = 5): Promise<Run[]> {
  const s = await db();
  return rows<Run>(await s.from("runs").select("*").order("started_at", { ascending: false }).limit(limit));
}

export async function latestRegime(): Promise<Regime | null> {
  const s = await db();
  return rows<Regime>(await s.from("regime").select("*").order("as_of", { ascending: false }).limit(1))[0] ?? null;
}

export async function regimeAt(asOf: string): Promise<Regime | null> {
  const s = await db();
  return rows<Regime>(await s.from("regime").select("*").eq("as_of", asOf).limit(1))[0] ?? null;
}

export async function weekDates(): Promise<string[]> {
  const s = await db();
  const r = rows<{ as_of: string }>(await s.from("regime").select("as_of").order("as_of", { ascending: false }).limit(104));
  return r.map((x) => x.as_of);
}

export async function signals(filter: { asOf?: string; symbol?: string } = {}): Promise<Signal[]> {
  const s = await db();
  let q = s.from("signals").select("*").order("as_of", { ascending: false }).order("score", { ascending: false });
  if (filter.asOf) q = q.eq("as_of", filter.asOf);
  if (filter.symbol) q = q.eq("symbol", filter.symbol);
  return rows<Signal>(await q.limit(2000));
}

export async function signalById(id: string): Promise<Signal | null> {
  const s = await db();
  return rows<Signal>(await s.from("signals").select("*").eq("id", id).limit(1))[0] ?? null;
}

export async function events(signalIds: string[]): Promise<SignalEvent[]> {
  if (!signalIds.length) return [];
  const s = await db();
  const out: SignalEvent[] = [];
  for (let i = 0; i < signalIds.length; i += 200) {
    const chunk = signalIds.slice(i, i + 200);
    out.push(...rows<SignalEvent>(await s.from("signal_events").select("*").in("signal_id", chunk).order("ts")));
  }
  return out;
}

export async function outcomes(signalIds: string[]): Promise<Outcome[]> {
  if (!signalIds.length) return [];
  const s = await db();
  const out: Outcome[] = [];
  for (let i = 0; i < signalIds.length; i += 200) {
    out.push(...rows<Outcome>(await s.from("signal_outcomes").select("*").in("signal_id", signalIds.slice(i, i + 200))));
  }
  return out;
}

export async function watchlist(asOf: string): Promise<WatchItem[]> {
  const s = await db();
  const [wlRes, runRes] = await Promise.all([
    s.from("watchlist").select("*").eq("as_of", asOf).order("conv_rank", { ascending: false }),
    s.from("runs").select("id").eq("kind", "weekly").eq("as_of", asOf).order("started_at", { ascending: false }).limit(1),
  ]);
  const preferredRunId = rows<{ id: string }>(runRes)[0]?.id ?? null;
  const raw = rows<WatchItem & { run_id?: string | null }>(wlRes);
  return dedupeWatchlist(raw, preferredRunId);
}

export async function scoresAt(asOf: string, symbols?: string[]): Promise<Score[]> {
  const s = await db();
  let q = s.from("scores_weekly").select("*").eq("as_of", asOf);
  if (symbols) q = q.in("symbol", symbols);
  return rows<Score>(await q.limit(1000));
}

export async function eligibleCount(asOf: string): Promise<number> {
  const s = await db();
  const r = await s.from("scores_weekly").select("symbol", { count: "exact", head: true }).eq("as_of", asOf).eq("eligible", true);
  if (r.error) throw new Error(r.error.message);
  return r.count ?? 0;
}

export async function scoreHistory(symbol: string): Promise<Score[]> {
  const s = await db();
  return rows<Score>(await s.from("scores_weekly").select("*").eq("symbol", symbol).order("as_of", { ascending: false }).limit(104));
}

export async function ticker(symbol: string): Promise<Ticker | null> {
  const s = await db();
  return rows<Ticker>(await s.from("tickers").select("symbol,name,gics_sector,gics_industry").eq("symbol", symbol).limit(1))[0] ?? null;
}

export async function tickers(symbols: string[]): Promise<Ticker[]> {
  if (!symbols.length) return [];
  const s = await db();
  return rows<Ticker>(await s.from("tickers").select("symbol,name,gics_sector,gics_industry").in("symbol", symbols));
}

export async function bars(symbol: string, from: string): Promise<Bar[]> {
  const s = await db();
  const out: Bar[] = [];
  // PostgREST caps responses at 1000 rows: page through ~3 years.
  for (let page = 0; page < 10; page++) {
    const r = rows<Bar>(
      await s
        .from("prices_daily")
        .select("date,open,high,low,close,volume")
        .eq("symbol", symbol)
        .gte("date", from)
        .order("date")
        .range(page * 1000, page * 1000 + 999),
    );
    out.push(...r);
    if (r.length < 1000) break;
  }
  return out;
}

export async function lastCloses(symbols: string[]): Promise<Record<string, { date: string; close: number }>> {
  if (!symbols.length) return {};
  const s = await db();
  const since = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
  const r = rows<{ symbol: string; date: string; close: number }>(
    await s.from("prices_daily").select("symbol,date,close").in("symbol", symbols).gte("date", since).order("date"),
  );
  const out: Record<string, { date: string; close: number }> = {};
  for (const x of r) out[x.symbol] = { date: x.date, close: x.close };
  return out;
}

export async function latestEurusd(): Promise<{ date: string; eurusd: number } | null> {
  const s = await db();
  return rows<{ date: string; eurusd: number }>(await s.from("fx_daily").select("*").order("date", { ascending: false }).limit(1))[0] ?? null;
}

export async function upcomingEarnings(symbols: string[], from: string): Promise<Earnings[]> {
  if (!symbols.length) return [];
  const s = await db();
  return rows<Earnings>(await s.from("earnings_calendar").select("symbol,date,time").in("symbol", symbols).gte("date", from).order("date"));
}

export async function settings(): Promise<Record<string, unknown>> {
  const s = await db();
  const r = rows<{ key: string; value: unknown }>(await s.from("settings").select("key,value"));
  return Object.fromEntries(r.map((x) => [x.key, x.value]));
}

export async function positions(status?: "open" | "closed"): Promise<Position[]> {
  const s = await db();
  let q = s.from("positions").select("*").order("opened_at", { ascending: false });
  if (status) q = q.eq("status", status);
  return rows<Position>(await q);
}

export async function fills(positionIds: string[]): Promise<Fill[]> {
  if (!positionIds.length) return [];
  const s = await db();
  return rows<Fill>(await s.from("fills").select("*").in("position_id", positionIds).order("ts").order("created_at"));
}

export async function fundamentalsAnnual(symbol: string): Promise<import("@/lib/fundamentals").PeriodRow[]> {
  const s = await db();
  return rows<import("@/lib/fundamentals").PeriodRow>(
    await s.from("fundamentals_annual").select("period_end,fiscal_period,data").eq("symbol", symbol).order("period_end"),
  );
}

export async function regimeHistory(): Promise<Regime[]> {
  const s = await db();
  return rows<Regime>(await s.from("regime").select("*").order("as_of").limit(1000));
}

export async function closes(symbols: string[], from: string): Promise<Record<string, { date: string; close: number }[]>> {
  const s = await db();
  const out: Record<string, { date: string; close: number }[]> = {};
  await Promise.all(
    symbols.map(async (sym) => {
      const acc: { date: string; close: number }[] = [];
      for (let page = 0; page < 5; page++) {
        const r = rows<{ date: string; close: number }>(
          await s.from("prices_daily").select("date,close").eq("symbol", sym).gte("date", from).order("date").range(page * 1000, page * 1000 + 999),
        );
        acc.push(...r);
        if (r.length < 1000) break;
      }
      out[sym] = acc;
    }),
  );
  return out;
}

export async function macro(series: string[], from: string): Promise<Record<string, { date: string; value: number }[]>> {
  const s = await db();
  const out: Record<string, { date: string; value: number }[]> = Object.fromEntries(series.map((x) => [x, []]));
  for (let page = 0; page < 10; page++) {
    const r = rows<{ series: string; date: string; value: number }>(
      await s.from("macro_daily").select("series,date,value").in("series", series).gte("date", from).order("date").range(page * 1000, page * 1000 + 999),
    );
    for (const x of r) out[x.series]?.push({ date: x.date, value: x.value });
    if (r.length < 1000) break;
  }
  return out;
}

export async function llmReports(symbol: string): Promise<import("@/lib/analyst").LlmRow[]> {
  const s = await db();
  return rows<import("@/lib/analyst").LlmRow>(
    await s
      .from("llm_reports")
      .select("symbol,accession_nos,model,prompt_version,report,error,created_at")
      .eq("symbol", symbol)
      .order("created_at", { ascending: false })
      .limit(5),
  );
}

export async function theses(positionIds: string[]): Promise<import("@/lib/theses").Thesis[]> {
  if (!positionIds.length) return [];
  const s = await db();
  return rows<import("@/lib/theses").Thesis>(await s.from("theses").select("position_id,thesis,invalidators,updated_at").in("position_id", positionIds));
}

/** Last close on or before `day` (within 6 calendar days) for each symbol. */
export async function closesOn(symbols: string[], day: string): Promise<Record<string, number>> {
  const s = await db();
  const from = new Date(Date.parse(day) - 6 * 86_400_000).toISOString().slice(0, 10);
  const out: Record<string, number> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const r = rows<{ symbol: string; date: string; close: number }>(
      await s.from("prices_daily").select("symbol,date,close").in("symbol", symbols.slice(i, i + 100)).gte("date", from).lte("date", day).order("date"),
    );
    for (const x of r) out[x.symbol] = x.close; // ascending: the last one wins
  }
  return out;
}

export type IntegralRow = {
  id: string;
  symbol: string;
  as_of: string;
  model: string;
  prompt_version: string;
  report: import("@/lib/llm/integral").IntegralReport | null;
  facts: Record<string, string | number | boolean | null>;
  error: string | null;
  requests: number;
  cost_usd: number | string;
  created_at: string;
};

/** On-demand integral analyses of a company, newest first. */
export async function integralAnalyses(symbol: string): Promise<IntegralRow[]> {
  const s = await db();
  return rows<IntegralRow>(
    await s.from("llm_analyses").select("id,symbol,as_of,model,prompt_version,report,facts,error,requests,cost_usd,created_at").eq("symbol", symbol).order("created_at", { ascending: false }).limit(10),
  );
}

/** Spend (USD) and requests of the current UTC month, across the pipeline reports and on-demand analyses. */
export async function llmUsage(): Promise<{ costs: { cost_usd: number | string | null; created_at: string }[]; requestsToday: number }> {
  const s = await db();
  const monthStart = `${new Date().toISOString().slice(0, 7)}-01T00:00:00Z`;
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const [a, b, c, d] = await Promise.all([
    s.from("llm_reports").select("cost_usd,created_at").gte("created_at", monthStart),
    s.from("llm_analyses").select("cost_usd,created_at,requests").gte("created_at", monthStart),
    s.from("pf_analysis_explanations").select("cost_usd,created_at,requests").gte("created_at", monthStart),
    s.from("signal_reviews").select("cost_usd,created_at").gte("created_at", monthStart),
  ]);
  // Pipeline rows (analyst reports and signal reviews, ADR-0016): they count for the monthly budget.
  // A missing signal_reviews table (migration not applied yet) must not break /estado.
  const ra = [...rows<{ cost_usd: number | string | null; created_at: string }>(a), ...(d.error ? [] : (d.data as { cost_usd: number | string | null; created_at: string }[]))];
  // The on-demand ticker analyses and the analyzer explanations share one monthly budget and one daily cap.
  const rb = [...rows<{ cost_usd: number | string | null; created_at: string; requests: number }>(b), ...rows<{ cost_usd: number | string | null; created_at: string; requests: number }>(c)];
  return { costs: [...ra, ...rb], requestsToday: rb.filter((r) => r.created_at >= dayStart).reduce((n, r) => n + r.requests, 0) };
}

/** Last session stored in prices_daily (for /estado). */
export async function lastMarketDate(): Promise<string | null> {
  const s = await db();
  return rows<{ date: string }>(await s.from("prices_daily").select("date").order("date", { ascending: false }).limit(1))[0]?.date ?? null;
}

// --- company page (Fase 2 tables) ----------------------------------------------------------------

export type MetricsSnapshot = { symbol: string; as_of: string; metrics: Record<string, number | null>; quality_status: string; quality_detail: { rules?: Record<string, { passed: boolean | null; detail?: string }>; failed?: string[]; dq_flags?: string[] } };
export type Filing = { accession_no: string; form: string; period_end: string | null; filed_at: string | null; accepted_at: string; url: string; items: string | null };

export async function metricsSnapshot(symbol: string): Promise<MetricsSnapshot | null> {
  const s = await db();
  return rows<MetricsSnapshot>(await s.from("metrics_snapshot").select("*").eq("symbol", symbol).order("as_of", { ascending: false }).limit(1))[0] ?? null;
}

/** Latest snapshot of every company of a GICS sector (same as_of as the reference). */
export async function sectorSnapshots(sector: string, asOf: string): Promise<MetricsSnapshot[]> {
  const s = await db();
  const syms = rows<{ symbol: string }>(await s.from("tickers").select("symbol").eq("gics_sector", sector)).map((x) => x.symbol);
  if (!syms.length) return [];
  return rows<MetricsSnapshot>(await s.from("metrics_snapshot").select("symbol,as_of,metrics,quality_status").eq("as_of", asOf).in("symbol", syms));
}

export async function filings(symbol: string, limit = 20): Promise<Filing[]> {
  const s = await db();
  return rows<Filing>(await s.from("filings").select("accession_no,form,period_end,filed_at,accepted_at,url,items").eq("symbol", symbol).order("accepted_at", { ascending: false }).limit(limit));
}

export async function quarterlyFundamentals(symbol: string): Promise<import("@/lib/company").FundRow[]> {
  const s = await db();
  const since = new Date(Date.now() - 4 * 366 * 86_400_000).toISOString().slice(0, 10);
  return rows<import("@/lib/company").FundRow>(await s.from("fundamentals").select("period_end,fiscal_period,accepted_at,data").eq("symbol", symbol).eq("fiscal_period", "Q").gte("period_end", since).order("period_end", { ascending: false }).limit(60));
}

/** FINRA short interest, newest first (R8, ADR-0015). */
export async function shortInterest(symbol: string, limit = 12): Promise<ShortInterest[]> {
  const s = await db();
  const r = await s.from("short_interest").select("*").eq("symbol", symbol).order("settlement_date", { ascending: false }).limit(limit);
  return r.error ? [] : ((r.data ?? []) as ShortInterest[]); // context: never breaks the page
}

/** EDGAR full-text forensic alarms of the last `days` days (R9, ADR-0015), newest first. */
export async function forensicFlags(symbols: string[], days = 730): Promise<ForensicFlag[]> {
  if (!symbols.length) return [];
  const s = await db();
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const r = await s.from("forensic_flags").select("*").in("symbol", symbols).gte("file_date", since).order("file_date", { ascending: false }).limit(200);
  return r.error ? [] : ((r.data ?? []) as ForensicFlag[]); // context: never breaks the page
}

export async function membership(symbol: string): Promise<{ start_date: string; end_date: string | null }[]> {
  const s = await db();
  return rows<{ start_date: string; end_date: string | null }>(await s.from("constituents_history").select("start_date,end_date").eq("symbol", symbol).order("start_date"));
}

// --- universe and market map ---------------------------------------------------------------------

export async function allTickers(): Promise<Ticker[]> {
  const s = await db();
  return rows<Ticker>(await s.from("tickers").select("symbol,name,gics_sector,gics_industry").order("symbol").limit(2000));
}

/** Sessions stored in prices_daily on or before `to`, newest first (from SPY, always present). */
export async function sessions(to: string, n: number): Promise<string[]> {
  const s = await db();
  return rows<{ date: string }>(await s.from("prices_daily").select("date").eq("symbol", "SPY").lte("date", to).order("date", { ascending: false }).limit(n)).map((x) => x.date);
}

/** Close of every symbol on one session (paginated: ~500 rows). */
export async function closesOnSession(day: string): Promise<Record<string, number>> {
  const s = await db();
  const out: Record<string, number> = {};
  for (let from = 0; ; from += 1000) {
    const r = rows<{ symbol: string; close: number }>(await s.from("prices_daily").select("symbol,close").eq("date", day).range(from, from + 999));
    for (const x of r) out[x.symbol] = Number(x.close);
    if (r.length < 1000) return out;
  }
}

/** 8-K events and late-filing notices of some symbols since a date (newest first). */
export async function recentEvents(symbols: string[], since: string): Promise<(Filing & { symbol: string })[]> {
  if (!symbols.length) return [];
  const s = await db();
  return rows<Filing & { symbol: string }>(
    await s.from("filings").select("symbol,accession_no,form,period_end,filed_at,accepted_at,url,items").in("symbol", symbols).gte("accepted_at", since).or("items.not.is.null,form.like.NT*").order("accepted_at", { ascending: false }).limit(50),
  );
}

/** Daily Fama-French factors of one region (French library, decimals), from `from` on. */
export async function factorDays(region: "us" | "developed", from: string): Promise<import("@/lib/factors").FactorDay[]> {
  const s = await db();
  const out: import("@/lib/factors").FactorDay[] = [];
  for (let page = 0; page < 10; page++) {
    const r = rows<Record<string, string | number | null>>(
      await s.from("factors_daily").select("date,mkt_rf,smb,hml,rmw,cma,mom,rf").eq("region", region).gte("date", from).order("date").range(page * 1000, page * 1000 + 999),
    );
    for (const x of r) {
      if ([x.mkt_rf, x.smb, x.hml, x.rmw, x.cma, x.mom, x.rf].some((v) => v === null)) continue;
      out.push({ date: String(x.date), mkt_rf: Number(x.mkt_rf), smb: Number(x.smb), hml: Number(x.hml), rmw: Number(x.rmw), cma: Number(x.cma), mom: Number(x.mom), rf: Number(x.rf) });
    }
    if (r.length < 1000) break;
  }
  return out;
}

/** Backtest trials by period and status (VALIDATION §6); only the counts, the report is the CLI's. */
export async function trialCounts(): Promise<{ period: string; status: string }[]> {
  const s = await db();
  return rows<{ period: string; status: string }>(await s.from("backtest_trials").select("period,status").limit(10000));
}

/** Decision journal (P6), newest first, and its reviews. */
export async function journal(): Promise<import("@/lib/journal").JournalEntry[]> {
  const s = await db();
  return rows<Record<string, unknown>>(
    await s.from("decision_journal").select("id,decided_at,scope,action,symbol,price,currency,thesis,sell_if,horizon_months,confidence").order("decided_at", { ascending: false }).limit(500),
  ).map((r) => ({ ...r, price: r.price === null ? null : Number(r.price) }) as import("@/lib/journal").JournalEntry);
}

export async function journalReviews(): Promise<import("@/lib/journal").JournalReview[]> {
  const s = await db();
  return rows<Record<string, unknown>>(await s.from("decision_reviews").select("journal_id,due_months,reviewed_at,outcome,price,note").limit(2000)).map(
    (r) => ({ ...r, price: r.price === null ? null : Number(r.price) }) as import("@/lib/journal").JournalReview,
  );
}


// --- ADR-0016: devil's-advocate review, day view and attention (context; never break a page) ---

/** Reviews of the signals of `symbol`, newest first. */
export async function signalReviews(symbol: string, limit = 5): Promise<import("@/lib/review").ReviewRow[]> {
  const s = await db();
  const r = await s
    .from("signal_reviews")
    .select("signal_id,symbol,as_of,model,prompt_version,sources,review,error,created_at")
    .eq("symbol", symbol)
    .order("created_at", { ascending: false })
    .limit(limit);
  return r.error ? [] : (r.data as import("@/lib/review").ReviewRow[]);
}

/** Reviews of a set of signals (for /semana). */
export async function reviewsFor(signalIds: string[]): Promise<import("@/lib/review").ReviewRow[]> {
  if (!signalIds.length) return [];
  const s = await db();
  const r = await s.from("signal_reviews").select("signal_id,symbol,as_of,model,prompt_version,sources,review,error,created_at").in("signal_id", signalIds);
  return r.error ? [] : (r.data as import("@/lib/review").ReviewRow[]);
}

/** Latest day-view requests, newest first. */
export async function dayViewRequests(limit = 10): Promise<import("@/lib/day-view").DayViewRequest[]> {
  const s = await db();
  const r = await s.from("day_view_requests").select("*").order("requested_at", { ascending: false }).limit(limit);
  return r.error ? [] : (r.data as import("@/lib/day-view").DayViewRequest[]);
}

export type DayViewRow = {
  as_of: string;
  symbol: string;
  eligible: boolean | null;
  conv_rank: number | null;
  fund_rank: number | null;
  mom_rank: number | null;
  funnel: import("@/lib/funnel").Funnel | null;
  context: import("@/lib/funnel").Context | null;
  close: number | null;
  computed_at: string;
};

/** The latest day view (all members of its date), or null. */
export async function latestDayView(): Promise<{ as_of: string; rows: DayViewRow[] } | null> {
  const s = await db();
  const last = await s.from("day_view").select("as_of").order("as_of", { ascending: false }).limit(1);
  const as_of = last.error ? undefined : (last.data?.[0] as { as_of: string } | undefined)?.as_of;
  if (!as_of) return null;
  const r = await s.from("day_view").select("*").eq("as_of", as_of).limit(1000);
  return r.error ? null : { as_of, rows: r.data as DayViewRow[] };
}

/** Attention log of `symbol`, newest week first. */
export async function attention(symbol: string, limit = 12): Promise<import("@/lib/attention").Attention[]> {
  const s = await db();
  const r = await s.from("attention_weekly").select("*").eq("symbol", symbol).order("as_of", { ascending: false }).limit(limit);
  return r.error ? [] : (r.data as import("@/lib/attention").Attention[]);
}
