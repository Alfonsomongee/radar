import { Stat, Table, Td, inputCls } from "@/components/ui-bits";
import { saveFundSnapshot } from "@/app/(app)/patrimonio/[instrumento]/actions";
import { SubmitButton } from "@/components/submit-button";
import { formatMetric, isStale, MANUAL_FUND_METRICS, METRICS } from "@/lib/wealth/metrics/facts";
import type { MetricContext } from "@/lib/wealth/metrics/load";

const p = (x: number | null) => (x === null ? "—" : `${x.toLocaleString("es-ES", { maximumFractionDigits: 1 })} %`);

/** Metrics panel of one asset: risk from our own prices, stored external metrics and, for funds, the monthly manual snapshot form. */
export function AssetMetrics({ ctx, instrumentId, kind, today }: { ctx: MetricContext; instrumentId: string; kind: string; today: string }) {
  const r = ctx.risk;
  return (
    <div className="flex flex-col gap-3">
      {r ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Stat label="Volatilidad (1 año)" value={p(r.volatilityPct)} hint="anualizada" />
          <Stat label="Caída máxima" value={p(r.maxDrawdownPct)} hint={r.maxDrawdownFrom ? `${r.maxDrawdownFrom} → ${r.maxDrawdownTo}` : undefined} />
          <Stat label="Desde el máximo" value={p(r.currentDrawdownPct)} />
          <Stat label="Rentabilidad 1 año" value={p(r.return1yPct)} />
          <Stat label="3 años (anual)" value={p(r.return3yAnnPct)} />
          <Stat label="5 años (anual)" value={p(r.return5yAnnPct)} hint={`historia desde ${r.firstDate}`} />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Sin precios suficientes para calcular el riesgo.</p>
      )}
      {ctx.rows.length > 0 && (
        <Table head={["Métrica", "Valor", "Fecha", "Fuente"]}>
          {ctx.rows.map((m) => (
            <tr key={`${m.scope}-${m.metric}`} title={METRICS[m.metric]?.ref}>
              <Td>{METRICS[m.metric]?.label ?? m.metric}</Td>
              <Td className="tabular-nums">{formatMetric(m.metric, m.value, m.text_value)}</Td>
              <Td className={isStale(m.date, today) ? "text-warn" : ""}>{m.date}{isStale(m.date, today) ? " (antiguo)" : ""}</Td>
              <Td className="text-muted-foreground text-xs">{m.source}</Td>
            </tr>
          ))}
        </Table>
      )}
      {kind === "cripto" && ctx.rows.length === 0 && (
        <p className="text-muted-foreground text-sm">Sin métricas on-chain todavía: pulsa «Actualizar métricas» en /patrimonio.</p>
      )}
      {kind === "fondo" && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Anotar la ficha mensual del fondo</summary>
          <form action={saveFundSnapshot} className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            <input type="hidden" name="instrument_id" value={instrumentId} />
            <label className="flex flex-col gap-1">
              Fecha de la ficha
              <input name="date" type="date" required defaultValue={today} className={inputCls} />
            </label>
            {MANUAL_FUND_METRICS.map((m) => (
              <label key={m} className="flex flex-col gap-1">
                {METRICS[m]?.label ?? m}
                <input name={m} inputMode="decimal" placeholder={m.endsWith("_pct") ? "%" : ""} className={inputCls} />
              </label>
            ))}
            <div className="col-span-full flex items-center gap-3">
              <SubmitButton pending="Guardando">Guardar ficha</SubmitButton>
              <span className="text-muted-foreground text-xs">Copia las cifras de la ficha de la gestora con tu ISIN. Los campos vacíos no se guardan.</span>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}
