import { MARKER_LEGEND, SIGNAL_DISCLAIMER, type SignalCardData } from "@/lib/charts/signals/layer";

const n = (x: number, d = 2) => x.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Compact strip of the quantitative signal layer (block D2): weekly regime, daily state, aligned action, indicative weight, ATR stop, vetoes and Radar confluence for the bar under
 * the cursor. A descriptive reading aid, not an order. */
export function SignalCard({ card }: { card: SignalCardData }) {
  const cell = "flex items-baseline gap-1.5 whitespace-nowrap";
  const dim = "text-muted-foreground";
  return (
    <aside aria-label="Señal cuantitativa" className="bg-background/80 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border px-3 py-1.5 text-xs">
      <span className="font-semibold tracking-wide uppercase">
        Señal cuantitativa · {card.tf}{" "}
        <span className="text-muted-foreground font-normal normal-case">{card.profileLabel}</span>{" "}
        <span title={`${SIGNAL_DISCLAIMER}${card.note ? `\n\n${card.note}` : ""}`} className="text-muted-foreground cursor-help font-normal">
          ⓘ
        </span>
      </span>
      {card.regime1w && (
        <span className={cell} title={card.note ?? undefined}>
          <span className={dim}>Régimen 1W</span>
          <span className="font-medium">{card.regime1w.label}</span>
          {card.regime1w.state && <span className={dim}>({card.regime1w.state})</span>}
          {card.regime1w.refDate && <span className={dim}>· semana cerrada {card.regime1w.refDate}</span>}
        </span>
      )}
      <span className={cell}>
        <span className={dim}>{card.tf === "1D" ? "Estado 1D" : "Estado 1W"}</span>
        <span className="font-medium">{card.state}</span>
      </span>
      {card.action && (
        <span className={cell}>
          <span className={dim}>Acción alineada</span>
          <span className="font-medium">{card.action}</span>
        </span>
      )}
      {card.ready && (
        <>
          <span className={cell} title="Presupuesto de volatilidad orientativo: σ objetivo / σ de Yang-Zhang, entre 25 % y 100 %, escalado por la posición y la alineación. No es un tamaño de orden.">
            <span className={dim}>Peso orientativo</span>
            <span className="font-medium tabular-nums">{card.weightPct} %</span>
          </span>
          <span className={cell} title="Stop móvil de la máquina de estados (cierre − múltiplo × ATR 14), comprobado siempre con el valor heredado de la barra anterior">
            <span className={dim}>Stop ATR</span>
            <span className="font-medium tabular-nums">{card.stop === null ? "—" : n(card.stop)}</span>
          </span>
          <span className={cell}>
            <span className={dim}>Vetos</span>
            <span className={card.vetos.length ? "font-medium text-amber-600" : "font-medium"}>{card.vetos.length ? card.vetos.join(" · ") : "—"}</span>
          </span>
        </>
      )}
      {card.radar && (
        <span className={cell} title="Señales Radar (solo lectura): escala la entrada de una acción a 100 % (señal activa) o 75 % (sin señal)">
          <span className={dim}>Confluencia Radar</span>
          <span className="font-medium">{card.radar}</span>
        </span>
      )}
      <span className={`${cell} ${dim} ml-auto`} aria-label="Leyenda de marcadores">
        {MARKER_LEGEND.map((m) => (
          <span key={m.action}>{m.text}</span>
        ))}
      </span>
    </aside>
  );
}
