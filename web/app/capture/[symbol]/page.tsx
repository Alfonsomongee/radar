import { notFound } from "next/navigation";
import { AdvancedChart } from "@/components/charts/advanced-chart";
import { parseChartState } from "@/lib/charts/chart-state";
import { isCryptoSymbol, normalizeSymbol } from "@/lib/charts/symbols";

export const dynamic = "force-dynamic";

export default async function CaptureChartPage({
  params,
  searchParams,
}: {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.RADAR_CAPTURE_MODE !== "1") notFound();
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol || !isCryptoSymbol(symbol)) notFound();
  const state = parseChartState(await searchParams, symbol);
  const name = symbol === "BTCUSDT" ? "Bitcoin / Tether" : "Ethereum / Tether";

  return (
    <main className="bg-background text-foreground h-screen w-screen overflow-hidden">
      <AdvancedChart
        symbol={symbol}
        name={name}
        kind="crypto"
        initialState={state}
        initial={null}
        markers={[]}
        watchlist={[]}
        embedded
        captureMode
      />
    </main>
  );
}
