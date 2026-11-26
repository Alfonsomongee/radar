import { EmptyState } from "@/components/ui/data";
import { UniverseTable } from "@/components/universe-table";
import * as data from "@/lib/data";
import { dateShort } from "@/lib/format";
import type { UniverseRow } from "@/lib/universe";

export const metadata = { title: "Universo" };

const n = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x));

export default async function UniversePage() {
  const runs = await data.latestRuns(5);
  const weekly = runs.find((r) => r.kind === "weekly");
  if (!weekly) return <EmptyState title="Sin ejecución semanal publicada">El universo aparece tras la primera ejecución semanal.</EmptyState>;
  const t = weekly.as_of;
  const [scores, tickers, wl, days] = await Promise.all([data.scoresAt(t), data.allTickers(), data.watchlist(t), data.sessions(t, 6)]);
  const [last, prev] = [days[0], days[5]];
  const none: Record<string, number> = {};
  const [now, before] = await Promise.all([last ? data.closesOnSession(last) : none, prev ? data.closesOnSession(prev) : none]);
  const score = new Map(scores.map((s) => [s.symbol, s]));
  const watch = new Map(wl.map((w) => [w.symbol, w]));
  const rows: UniverseRow[] = tickers.map((tk) => {
    const s = score.get(tk.symbol);
    const w = watch.get(tk.symbol);
    const a = before[tk.symbol];
    const b = now[tk.symbol];
    return {
      symbol: tk.symbol,
      name: tk.name,
      sector: tk.gics_sector,
      eligible: s ? s.eligible : null,
      conv_rank: n(s?.conv_rank),
      fund_rank: n(s?.fund_rank),
      mom_rank: n(s?.mom_rank),
      watch: Boolean(w),
      missing: w?.missing_rules ?? [],
      ret1w: a && b ? b / a - 1 : null,
    };
  });
  const sectors = [...new Set(tickers.map((x) => x.gics_sector).filter((x): x is string => Boolean(x)))].sort();
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Universo</h1>
        <p className="text-muted-foreground text-sm">
          Las {tickers.length} empresas del S&amp;P 500 con la puntuación de la semana del {dateShort(t)}
          {last && prev ? ` y la variación del ${dateShort(prev, false)} al ${dateShort(last, false)}` : ""}. Los rangos son percentiles entre las elegibles (0–100).
        </p>
      </div>
      <UniverseTable rows={rows} sectors={sectors} />
    </>
  );
}
