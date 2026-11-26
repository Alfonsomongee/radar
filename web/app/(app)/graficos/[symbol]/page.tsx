import Link from "next/link";
import { notFound } from "next/navigation";
import { AdvancedChart } from "@/components/charts/advanced-chart";
import { requireUser } from "@/lib/auth";
import { parseChartState } from "@/lib/charts/chart-state";
import { loadSignalMarkers, loadStockInitial, loadWatchlist } from "@/lib/charts/page-data";
import { macroSpec } from "@/lib/charts/macro";
import { isCryptoSymbol, normalizeSymbol, symbolKind } from "@/lib/charts/symbols";
import * as data from "@/lib/data";

// Advanced technical-analysis chart (ADR-0018). Read-only: no writes to Supabase, nothing here touches the strategy or the pipeline.
// The server loads the stored history and the first candles; the client keeps them fresh (5-minute refresh, Binance WebSocket).
export const maxDuration = 60;

export default async function ChartPage({ params, searchParams }: PageProps<"/graficos/[symbol]">) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) notFound();
  await requireUser();
  const state = parseChartState(await searchParams, symbol);
  const kind = symbolKind(symbol);

  const [watchlist, tk] = await Promise.all([loadWatchlist(), kind === "stock" ? data.ticker(symbol) : Promise.resolve(null)]);
  const [initial, markers] = await Promise.all([kind === "stock" ? loadStockInitial(symbol, state.tf, state.ext) : Promise.resolve(null), kind === "stock" ? loadSignalMarkers(symbol) : Promise.resolve([])]);
  const name = isCryptoSymbol(symbol) ? (symbol === "BTCUSDT" ? "Bitcoin / Tether" : "Ethereum / Tether") : (macroSpec(symbol)?.name ?? tk?.name ?? watchlist.find((w) => w.symbol === symbol)?.name ?? "");

  return (
    // The shell limits pages to 64 rem; a chart workspace needs the width, so this page breaks out of it (up to 1700 px).
    <div className="relative left-1/2 flex w-[min(100vw-2rem,1700px)] -translate-x-1/2 flex-col gap-2 -mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">
          Gráficos · {symbol} {name && <span className="text-muted-foreground text-base font-normal">{name}</span>}
        </h1>
        {kind === "stock" && tk && (
          <Link href={`/ticker/${encodeURIComponent(symbol)}`} className="text-sm underline underline-offset-2">
            Ficha del radar
          </Link>
        )}
      </div>
      {initial && !initial.ok ? (
        <div role="alert" className="rounded border border-red-600/40 p-4 text-sm text-red-600">
          No se pudieron cargar las velas de {symbol}: {initial.error}
        </div>
      ) : (
        <AdvancedChart
          // A new timeframe or Pre/Post asks the server for fresh data: remount so the feed state starts clean.
          key={`${symbol}|${kind === "stock" ? state.tf : "c"}|${state.ext}`}
          symbol={symbol}
          name={name}
          kind={kind}
          initialState={state}
          initial={initial && initial.ok ? { base: initial.base, meta: { label: initial.label, delayMinutes: initial.delayMinutes, note: initial.note, fetchedAt: initial.fetchedAt } } : null}
          markers={markers}
          watchlist={watchlist}
        />
      )}
    </div>
  );
}
