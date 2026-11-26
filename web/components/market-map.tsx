import Link from "next/link";
import { pctSigned } from "@/lib/format";
import type { SectorMove } from "@/lib/universe";

// Strength of the tint grows with the size of the move; colour only says up or down.
function tint(ret: number | null): string {
  if (ret === null) return "var(--muted)";
  const a = Math.min(90, 12 + Math.abs(ret) * 100 * 12); // ±1 % ≈ 24 %, ±6 % ≈ 84 %
  return `color-mix(in oklch, var(${ret >= 0 ? "--gain" : "--loss"}) ${a.toFixed(0)}%, transparent)`;
}

/** Each sector as a row of small tiles, one per stock, tinted by its return in the period. */
export function MarketMap({ sectors }: { sectors: SectorMove[] }) {
  return (
    <div className="flex flex-col">
      {sectors.map((s) => (
        <div key={s.sector} className="grid gap-2 border-b py-3 last:border-b-0 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-4">
          <div className="flex items-baseline justify-between gap-3 text-sm md:flex-col md:items-start md:gap-0.5">
            <span>{s.sector}</span>
            <span className="text-muted-foreground text-xs tabular-nums">
              mediana {pctSigned(s.median)} · {s.up} suben, {s.down} bajan
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {s.tiles.map((t) => (
              <Link key={t.symbol} href={`/ticker/${encodeURIComponent(t.symbol)}`} title={`${t.symbol} ${pctSigned(t.ret)}`} className="flex h-7 min-w-11 items-center justify-center rounded-[4px] px-1 text-[10px] font-medium tabular-nums outline-offset-1 hover:outline hover:outline-1" style={{ background: tint(t.ret) }}>
                {t.symbol}
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
