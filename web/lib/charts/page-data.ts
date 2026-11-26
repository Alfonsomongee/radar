import "server-only";
import * as data from "@/lib/data";
import { addDays } from "@/lib/format";
import { resolveDailySeries, storedToBars } from "./daily-series";
import type { WatchItem } from "./categories";
import { isMacroSymbol, MACRO_HISTORY_START } from "./macro";
import { type OverlayMarker, signalMarkers } from "./markers";
import { ChartDataError, getChartPayload } from "./stock-data";
import { isIntraday, type Tf } from "./timeframes";
import type { Bar } from "./types";

// Server-side data of /graficos/[symbol] (ADR-0018): read-only on Supabase, candles from Alpaca (or Yahoo for intraday if configured).

export type StockInitial =
  | { ok: true; base: Bar[]; label: string; delayMinutes: number; note: string | null; fetchedAt: string; origin: string; stored: boolean }
  | { ok: false; error: string };

/** Initial candles of a stock. Intraday: Alpaca/Yahoo. 1D: `prices_daily` + Alpaca tail (full Alpaca if they disagree or the ticker is not stored). 1W/1M/3M: the full Alpaca daily history from 2016 (the view aggregates it). */
export async function loadStockInitial(symbol: string, tf: Tf, ext: boolean, nowMs = Date.now()): Promise<StockInitial> {
  try {
    if (isMacroSymbol(symbol)) {
      // Indices, VIX, yields, futures and the dollar: Yahoo daily candles from 2016 (the view aggregates them for 1W / 1M / 3M).
      const { payload } = await getChartPayload({ symbol, tf: "1d", ext: false, since: MACRO_HISTORY_START }, nowMs);
      return { ok: true, base: payload.bars, label: payload.label, delayMinutes: payload.delayMinutes, note: null, fetchedAt: payload.fetchedAt, origin: payload.source, stored: false };
    }
    if (isIntraday(tf)) {
      const { payload } = await getChartPayload({ symbol, tf: tf as "5m" | "15m" | "1h" | "4h", ext, since: "2016-01-01" }, nowMs);
      return { ok: true, base: payload.bars, label: payload.label, delayMinutes: payload.delayMinutes, note: payload.bars.length ? null : "Sin velas en este rango", fetchedAt: payload.fetchedAt, origin: payload.source, stored: false };
    }
    const from = addDays(new Date(nowMs).toISOString().slice(0, 10), -365 * 3 - 10);
    const stored = tf === "1d" ? storedToBars(await data.bars(symbol, from)) : [];
    const r = await resolveDailySeries({
      stored,
      mode: tf === "1d" ? "tail" : "full",
      fetchAlpaca: async (since) => (await getChartPayload({ symbol, tf: "1d", ext: false, since }, nowMs)).payload.bars,
    });
    return { ok: true, base: r.bars, label: r.label, delayMinutes: r.delayMinutes, note: r.note, fetchedAt: new Date(nowMs).toISOString(), origin: r.origin, stored: stored.length > 0 };
  } catch (e) {
    return { ok: false, error: e instanceof ChartDataError ? e.message : e instanceof Error ? e.message : "No se pudieron cargar las velas" };
  }
}

/** Markers of the signals the pipeline logged for `symbol` (empty when it has none). Read-only. */
export async function loadSignalMarkers(symbol: string): Promise<OverlayMarker[]> {
  const sigs = await data.signals({ symbol });
  if (!sigs.length) return [];
  const evs = await data.events(sigs.map((s) => s.id));
  return signalMarkers(sigs, evs);
}

/** Symbol, name and GICS sector / industry of every index member, for the quick watchlist (the sector drives its categories). */
export async function loadWatchlist(): Promise<WatchItem[]> {
  return (await data.allTickers()).map((t) => ({ symbol: t.symbol, name: t.name ?? t.symbol, sector: t.gics_sector, industry: t.gics_industry }));
}
