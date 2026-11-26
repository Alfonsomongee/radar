"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import * as wealth from "@/lib/wealth/data";
import { buildHistory, type PriceSeries } from "@/lib/wealth/history";
import { newShare, resolveQuery } from "@/lib/wealth/instrument-search";
import { D } from "@/lib/wealth/money";
import type { TargetRow } from "@/lib/wealth/targets";
import { build, MOVEMENT_KINDS, type MovementKind, MovementError } from "@/lib/wealth/movements";
import type { DailyPrice } from "@/lib/wealth/price-parsers";
import { fetchAlpaca, fetchCoingeckoHistory, fetchCoingeckoNow, fetchEcbEurusd, fetchYahoo } from "@/lib/wealth/price-sources";

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000));

const DEEP_DAYS = 1460; // ~4 years of USD share prices
const FX_DEEP_DAYS = 1830; // ~5 years of ECB EURUSD, so that SPY from Yahoo (5y) converts over its whole range
const MIN_COVERAGE_DAYS = 1278; // 3.5 years: below this the base rate of 3 years would be incomplete

/** «Actualizar precios»: fetches every verified source and upserts pf_prices. No scheduled job needed. */
export async function refreshPrices() {
  await requireUser();
  let msg: string;
  try {
    msg = await runRefresh();
  } catch (e) {
    msg = `No se pudieron actualizar los precios: ${(e as Error).message}`;
  }
  revalidatePath("/patrimonio");
  redirect(`/patrimonio?msg=${encodeURIComponent(msg.slice(0, 600))}`);
}

async function runRefresh(): Promise<string> {
  await requireUser();
  const supabase = await createClient();
  const ins = await wealth.instruments();
  const lastRows = await supabase.from("pf_prices").select("instrument_id,date").order("date", { ascending: false }).limit(5000);
  if (lastRows.error) throw new Error(lastRows.error.message);
  const last = new Map<string, string>();
  for (const r of lastRows.data as { instrument_id: string; date: string }[]) if (!last.has(r.instrument_id)) last.set(r.instrument_id, r.date);

  const today = day(new Date());
  const rows: { instrument_id: string; date: string; price: string; currency: string; source: string; fetched_at: string; is_stale: boolean; open: string | null; high: string | null; low: string | null; volume: string | null }[] = [];
  const errors: string[] = [];
  const now = new Date().toISOString();
  const put = (id: string, ps: DailyPrice[], currency: string, source: string) => {
    for (const p of ps) {
      rows.push({
        instrument_id: id, date: p.date, price: p.price, currency, source, fetched_at: now, is_stale: false,
        open: p.open ?? null, high: p.high ?? null, low: p.low ?? null, volume: p.volume ?? null,
      });
    }
  };

  // Instruments whose stored history has no OHLCV yet (stored before the columns existed): one full-range refresh.
  const ohlcCandidates = ins.filter((x) => ["cripto", "accion", "etf"].includes(x.kind) && (x.price_source === "yahoo" || x.price_source === "alpaca"));
  const backfill = new Set<string>();
  for (const i of ohlcCandidates) {
    const r = await supabase.from("pf_prices").select("date").eq("instrument_id", i.id).is("high", null).limit(1);
    if (!r.error && (r.data?.length ?? 0) > 0) backfill.add(i.id);
  }
  // The measurement needs 3 years of base rate in EUR: USD shares and the ECB rate must reach back ~4 years. When the
  // oldest stored price covers less than 3.5 years, the series is refetched over the deep range (idempotent upsert).
  const deepFrom = addDays(today, -DEEP_DAYS);
  const needsDepth = async (id: string): Promise<boolean> => {
    const r = await supabase.from("pf_prices").select("date").eq("instrument_id", id).order("date", { ascending: true }).limit(1);
    const oldest = r.error ? null : ((r.data?.[0] as { date: string } | undefined)?.date ?? null);
    return oldest !== null && oldest > addDays(today, -MIN_COVERAGE_DAYS);
  };
  const shallow = new Set<string>();
  for (const i of ins.filter((x) => (x.kind === "accion" || x.kind === "etf") && x.price_source === "alpaca")) if (await needsDepth(i.id)) shallow.add(i.id);
  const fullRange = (id: string) => !last.has(id) || backfill.has(id) || shallow.has(id);

  // Yahoo (funds): the first time a long range, afterwards the last month.
  const yahooRows = ins.filter((x) => x.price_source === "yahoo" && x.price_symbol);
  const yahoo = await Promise.all(yahooRows.map((i) => fetchYahoo(i.price_symbol as string, fullRange(i.id) ? "5y" : "1mo")));
  yahooRows.forEach((i, k) => {
    const r = yahoo[k];
    if (r?.ok) put(i.id, r.data.prices, r.data.currency, "yahoo");
    else if (r) errors.push(r.error);
  });
  // Alpaca (stocks, USD)
  const alp = ins.filter((x) => x.price_source === "alpaca" && x.price_symbol);
  if (alp.length) {
    const oldest = alp.map((i) => last.get(i.id)).filter((d): d is string => !!d).sort()[0];
    const r = await fetchAlpaca(alp.map((i) => i.price_symbol as string), oldest && alp.every((i) => !fullRange(i.id)) ? addDays(oldest, -5) : deepFrom);
    if (r.ok) for (const i of alp) put(i.id, r.data[i.price_symbol as string] ?? [], "USD", "alpaca");
    else {
      // Fallback without secrets: Yahoo daily closes (same USD prices), flagged in the message.
      errors.push(`${r.error} (se usa Yahoo como respaldo)`);
      for (const i of alp) {
        const y = await fetchYahoo(i.price_symbol as string, fullRange(i.id) ? "5y" : "1mo");
        if (y.ok) put(i.id, y.data.prices, y.data.currency || "USD", "yahoo");
        else errors.push(y.error);
      }
    }
  }
  // CoinGecko (crypto, EUR): today's price; the first time also 365 days of history.
  const cg = ins.filter((x) => x.price_source === "coingecko" && x.coingecko_id);
  if (cg.length) {
    const now_ = await fetchCoingeckoNow(cg.map((i) => i.coingecko_id as string));
    if (now_.ok) for (const i of cg) {
      const p = now_.data[i.coingecko_id as string];
      if (p) put(i.id, [{ date: today, price: p }], "EUR", "coingecko");
      else errors.push(`CoinGecko ${i.ticker}: sin precio`);
    } else errors.push(now_.error);
    for (const i of cg.filter((x) => !last.has(x.id))) {
      const h = await fetchCoingeckoHistory(i.coingecko_id as string);
      if (h.ok) put(i.id, h.data, "EUR", "coingecko");
      else errors.push(h.error);
      await new Promise((r) => setTimeout(r, 2500)); // the public API is rate limited
    }
  }
  // ECB EURUSD (USD per EUR), stored as the EURUSD pseudo-instrument
  const fx = ins.find((x) => x.price_symbol === "ECB:EURUSD");
  if (fx) {
    const deepFx = !last.has(fx.id) || (await needsDepth(fx.id));
    const r = await fetchEcbEurusd(deepFx ? addDays(today, -FX_DEEP_DAYS) : addDays(last.get(fx.id) as string, -5));
    if (r.ok) put(fx.id, r.data, "USD", "ecb");
    else errors.push(r.error);
  }

  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const r = await supabase.from("pf_prices").upsert(chunk, { onConflict: "instrument_id,date" });
    if (r.error) errors.push(`pf_prices: ${r.error.message}`);
    else saved += chunk.length;
  }
  return `${saved} precios guardados${errors.length ? `. Fallos: ${errors.join(" · ")}` : ""}`;
}

/** Quick entry (+ Movimiento): validates, builds the ledger rows and inserts them in one request. */
export async function addMovement(form: FormData) {
  const user = await requireUser();
  const kind = String(form.get("kind") ?? "") as MovementKind;
  if (!MOVEMENT_KINDS.includes(kind)) redirect("/patrimonio/nuevo?error=" + encodeURIComponent("Tipo de movimiento no válido"));
  const f: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") f[k] = v;
  const [held, existing] = await Promise.all([wealth.instruments(), wealth.transactions()]);
  let instruments: typeof held = held;
  let created: ReturnType<typeof newShare> | null = null;
  // Purchases: the asset is searched by name/ticker; a share of the S&P 500 that is not in the catalog yet is created.
  if (kind === "compra" && f.instrument_query !== undefined) {
    const r = resolveQuery(f.instrument_query, held, await wealth.universe());
    if (r.kind === "error") redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent(r.message)}`);
    if (r.kind === "held") f.instrument_id = r.instrument.id;
    else {
      created = newShare(crypto.randomUUID(), r);
      f.instrument_id = created.id;
      instruments = [...held, created];
    }
  }
  let built;
  try {
    built = build(kind, f, { instruments, existing, today: day(new Date()), newId: () => crypto.randomUUID(), user: user.email });
  } catch (e) {
    if (e instanceof MovementError) redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  if (built.duplicateOf && form.get("confirm_duplicate") !== "on") {
    redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent("Posible duplicado: ya hay un movimiento igual ese día. Marca «Registrar de todos modos» si es correcto.")}`);
  }
  const supabase = await createClient();
  if (created) {
    const ci = await supabase.from("pf_instruments").insert(created);
    if (ci.error) redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent(`No se pudo dar de alta ${created.ticker}: ${ci.error.message}`)}`);
  }
  const ins = await supabase.from("pf_transactions").insert(built.txs);
  if (ins.error) redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent(ins.error.message)}`);
  if (built.links.length) {
    const l = await supabase.from("pf_transfer_links").insert(built.links);
    if (l.error) redirect(`/patrimonio/nuevo?tipo=${kind}&error=${encodeURIComponent(`Movimiento guardado, pero el enlace falló: ${l.error.message}`)}`);
  }
  revalidatePath("/patrimonio");
  const note = created ? `Movimiento registrado. ${created.ticker} es un valor nuevo: pulsa «Actualizar precios» para traer su cotización.` : "Movimiento registrado";
  redirect(`/patrimonio?msg=${encodeURIComponent(note)}`);
}

/**
 * «Recalcular histórico»: rebuilds `pf_snapshots` completely from the ledger and the stored prices.
 * Idempotent (derived data): it can be pressed any number of times and never diverges from the ledger.
 */
export async function rebuildHistory() {
  await requireUser();
  let msg: string;
  try {
    msg = await runRebuild();
  } catch (e) {
    msg = `No se pudo recalcular el histórico: ${(e as Error).message}`;
  }
  revalidatePath("/patrimonio");
  redirect(`/patrimonio?msg=${encodeURIComponent(msg.slice(0, 600))}`);
}

async function runRebuild(): Promise<string> {
  const supabase = await createClient();
  const [accounts, instruments, txs, prices] = await Promise.all([wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.allPrices()]);
  const series: PriceSeries = new Map();
  for (const p of prices) {
    const list = series.get(p.instrument_id) ?? [];
    list.push({ date: p.date, price: D(p.price), currency: p.currency });
    series.set(p.instrument_id, list);
  }
  const h = buildHistory(txs, instruments, accounts, series, day(new Date()));
  if (h.rows.length === 0) return "No hay movimientos: nada que reconstruir";
  const del = await supabase.from("pf_snapshots").delete().gte("date", "1900-01-01");
  if (del.error) return `No se pudo limpiar el histórico: ${del.error.message}`;
  for (let i = 0; i < h.rows.length; i += 500) {
    const r = await supabase.from("pf_snapshots").insert(h.rows.slice(i, i + 500));
    if (r.error) return `Histórico incompleto (${r.error.message}). Vuelve a pulsar «Recalcular histórico».`;
  }
  const name = (id: string) => instruments.find((x) => x.id === id)?.ticker ?? instruments.find((x) => x.id === id)?.name ?? id;
  const gaps = h.gaps.map((g) => `${name(g.instrumentId)} sin precio en ${g.dates} semana(s) (${g.firstDate} → ${g.lastDate})`);
  return `Histórico recalculado: ${h.dates.length} semanas, ${h.rows.length} filas${gaps.length ? `. Excluido por falta de precio: ${gaps.join(" · ")}` : ""}`;
}

/**
 * Saves the target allocation (scope 'type' by asset class, 'nucleo' by fund and 'bucket'). An empty field leaves that
 * target unchanged; a weight is a percentage 0-100. Weights that do not add up to 100 % are saved
 * (the owner may be filling them in step by step) and the page warns explicitly.
 */
export async function saveTargets(form: FormData) {
  await requireUser();
  const today = day(new Date());
  const rows: TargetRow[] = [];
  for (const [k, v] of form.entries()) {
    if (typeof v !== "string") continue;
    const m = /^(nucleo|bucket|type):(.+)$/.exec(k);
    if (!m || !v.trim()) continue;
    const raw = v.trim().replace(",", ".");
    if (!/^\d+(\.\d{1,4})?$/.test(raw) || Number(raw) > 100) redirect(`/patrimonio/objetivo?error=${encodeURIComponent(`Peso no válido en ${k}: usa un número entre 0 y 100`)}`);
    rows.push({ scope: m[1] as TargetRow["scope"], scope_id: m[2] as string, target_pct: raw, valid_from: today });
  }
  if (rows.length === 0) redirect(`/patrimonio/objetivo?error=${encodeURIComponent("No has indicado ningún peso")}`);
  const supabase = await createClient();
  const r = await supabase.from("pf_target_allocation").upsert(rows, { onConflict: "scope,scope_id,valid_from" });
  if (r.error) redirect(`/patrimonio/objetivo?error=${encodeURIComponent(r.error.message)}`);
  revalidatePath("/patrimonio");
  redirect(`/patrimonio?msg=${encodeURIComponent(`Asignación objetivo guardada (${rows.length} pesos)`)}`);
}

/**
 * «Actualizar métricas» (docs/METRICAS_ACTIVOS.md): on-chain context of BTC/ETH from Coin Metrics community
 * and the crypto Fear & Greed index, upserted in pf_metrics. Context only: no analyzer rule reads them.
 * The risk of every asset is not stored: it is recomputed from pf_prices on each page.
 */
export async function refreshMetrics() {
  await requireUser();
  let msg: string;
  try {
    msg = await runRefreshMetrics();
  } catch (e) {
    msg = `No se pudieron actualizar las métricas: ${(e as Error).message}`;
  }
  revalidatePath("/patrimonio");
  redirect(`/patrimonio?msg=${encodeURIComponent(msg.slice(0, 600))}`);
}

async function runRefreshMetrics(): Promise<string> {
  const { deriveOnChain, parseCoinMetrics, parseFearGreed } = await import("@/lib/wealth/metrics/external");
  const { fetchCoinMetrics, fetchFearGreed } = await import("@/lib/wealth/metrics/fetch");
  const today = day(new Date());
  const ins = await wealth.instruments();
  const scopeOf = (ticker: string) => ins.find((i) => i.kind === "cripto" && i.ticker === ticker)?.id;
  const rows: { scope: string; metric: string; date: string; value: number | null; text_value: string | null; source: string; fetched_at: string }[] = [];
  const done: string[] = [];
  const errors: string[] = [];
  const now = new Date().toISOString();

  const [cm, fg] = await Promise.all([fetchCoinMetrics(today), fetchFearGreed()]);
  if (cm.ok) {
    const parsed = parseCoinMetrics(cm.json);
    for (const [asset, ticker] of [["btc", "BTC"], ["eth", "ETH"]] as const) {
      const scope = scopeOf(ticker);
      if (!scope) continue; // not in the catalog: nothing to attach the metrics to
      const got = deriveOnChain(parsed, asset, scope);
      if (got.length) {
        rows.push(...got.map((r) => ({ ...r, text_value: r.text_value ?? null, fetched_at: now })));
        done.push(`${ticker} (${got.length} métricas, datos del ${got[0]?.date ?? "?"})`);
      } else errors.push(`Coin Metrics ${ticker}: sin datos`);
    }
  } else errors.push(cm.error);
  if (fg.ok) {
    const r = parseFearGreed(fg.json);
    if (r) {
      rows.push({ ...r, text_value: r.text_value ?? null, fetched_at: now });
      done.push(`miedo y codicia ${r.value} (${r.text_value ?? ""})`);
    } else errors.push("Miedo y codicia: respuesta sin datos");
  } else errors.push(fg.error);

  if (rows.length) {
    const supabase = await createClient();
    const up = await supabase.from("pf_metrics").upsert(rows, { onConflict: "scope,metric,date" });
    if (up.error) {
      if (/pf_metrics/.test(up.error.message)) throw new Error("falta la tabla pf_metrics (aplica la migración 20261113161854_pf_metrics.sql)");
      throw new Error(up.error.message);
    }
  }
  return `Métricas: ${done.length ? done.join(" · ") : "ninguna"}${errors.length ? `. Aviso: ${errors.join(" · ")}` : ""}`;
}
