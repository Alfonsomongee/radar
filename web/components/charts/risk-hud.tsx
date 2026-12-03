import type { RiskHud } from "@/lib/charts/hud";

const n = (x: number, d = 2) => x.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (x: number, d = 2) => `${x > 0 ? "+" : ""}${n(x, d)}`;
const DASH = "—";

/** Compact risk HUD: ATR(14), the 1.5x and 2.0x ATR ranges and the distance to SMA 50, SMA 200 and the last anchored VWAP. A reading aid, not an order. */
export function RiskHudPanel({ hud, unit, className = "top-1 right-16" }: { hud: RiskHud; unit: string; className?: string }) {
  return (
    <aside aria-label="HUD de riesgo" className={`bg-background/85 pointer-events-none absolute z-10 w-60 rounded border px-2 py-1.5 text-xs backdrop-blur-sm ${className}`}>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="font-semibold tracking-wide uppercase">HUD de riesgo</span>
        <span className="text-muted-foreground">Cierre {n(hud.close)}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted-foreground">ATR (14)</dt>
        <dd className="text-right tabular-nums">{hud.atr ? `${unit}${n(hud.atr.abs)} · ${n(hud.atr.pct)} %` : DASH}</dd>
        <dt className="text-muted-foreground" title="Volatilidad de rango anualizada: Yang-Zhang en 1D o superior, Garman-Klass en intradía. p = percentil móvil (hasta 252 barras)">
          Vol. {hud.vol?.estimator ?? "YZ/GK"}
        </dt>
        <dd className="text-right tabular-nums">{hud.vol ? `${n(hud.vol.annualPct, 1)} %${hud.vol.percentile !== null ? ` · p${Math.round(hud.vol.percentile)}` : ""}` : DASH}</dd>
        {[1.5, 2].map((m) => {
          const r = hud.ranges.find((x) => x.mult === m);
          return (
            <div key={m} className="contents">
              <dt className="text-muted-foreground">{String(m).replace(".", ",")}× ATR</dt>
              <dd className="text-right tabular-nums">{r ? `${n(r.lo)} – ${n(r.hi)}` : DASH}</dd>
            </div>
          );
        })}
      </dl>
      <table className="mt-1.5 w-full border-t pt-1">
        <caption className="text-muted-foreground pt-1 text-left">Distancia del precio (+ = por encima)</caption>
        <tbody>
          {hud.levels.map((l) => (
            <tr key={l.id}>
              <th scope="row" className="text-muted-foreground py-0.5 text-left font-normal">
                {l.label}
              </th>
              <td className="text-right tabular-nums">{l.price !== null ? n(l.price) : DASH}</td>
              <td className={`text-right tabular-nums ${l.pct === null ? "" : l.pct >= 0 ? "text-green-600" : "text-red-600"}`}>{l.pct !== null ? `${signed(l.pct)} %` : DASH}</td>
              <td className="text-muted-foreground text-right tabular-nums">{l.atrMult !== null ? `${signed(l.atrMult, 1)}×` : DASH}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  );
}
