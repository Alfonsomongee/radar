import { AdvancedChart } from "@/components/charts/advanced-chart";
import { type ChartState, type IndicatorId, isAvailable, parseChartState } from "@/lib/charts/chart-state";
import type { ChartLevel } from "@/lib/charts/levels";
import { macroSpec } from "@/lib/charts/macro";
import { loadSignalMarkers, loadStockInitial } from "@/lib/charts/page-data";
import { isCryptoSymbol, symbolKind } from "@/lib/charts/symbols";

type SearchParams = Record<string, string | string[] | undefined>;

/** The advanced chart (the same interface and tools as /graficos) embedded in another page. Server Component: it loads the first candles and the Radar markers and hands
 * them to the client chart; the page keeps its own URL parameters (the chart only owns its own ones, `mergeChartQuery`). `defaultInd` is what is switched on when the URL
 * does not say otherwise; `levels` are horizontal reference lines (the Radar's trigger, limit and stop). Read-only: nothing is written anywhere. */
export async function ChartEmbed({ symbol, name, params, defaultInd, levels = [] }: { symbol: string; name?: string; params: SearchParams; defaultInd?: IndicatorId[]; levels?: ChartLevel[] }) {
  const kind = symbolKind(symbol);
  const parsed = parseChartState(params, symbol);
  const state: ChartState = params.ind === undefined && defaultInd ? { ...parsed, ind: defaultInd.filter((id) => isAvailable(id, kind)) } : parsed;
  const [initial, markers] = await Promise.all([kind === "stock" ? loadStockInitial(symbol, state.tf, state.ext) : Promise.resolve(null), kind === "stock" ? loadSignalMarkers(symbol) : Promise.resolve([])]);
  if (initial && !initial.ok) {
    return (
      <div role="alert" className="rounded border border-red-600/40 p-4 text-sm text-red-600">
        No se pudieron cargar las velas de {symbol}: {initial.error}
      </div>
    );
  }
  const label = name ?? (isCryptoSymbol(symbol) ? symbol : (macroSpec(symbol)?.name ?? ""));
  return (
    <AdvancedChart
      // A new timeframe or Pre/Post asks the server for fresh data: remount so the feed state starts clean.
      key={`${symbol}|${kind === "stock" ? state.tf : "c"}|${state.ext}`}
      symbol={symbol}
      name={label}
      kind={kind}
      initialState={state}
      initial={initial && initial.ok ? { base: initial.base, meta: { label: initial.label, delayMinutes: initial.delayMinutes, note: initial.note, fetchedAt: initial.fetchedAt } } : null}
      markers={markers}
      watchlist={[]}
      embedded
      levels={levels}
    />
  );
}
