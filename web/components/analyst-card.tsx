import { type AnalystReport, GUIDANCE_LABEL, LEVEL_LABEL, type LlmRow, sourceRef } from "@/lib/analyst";
import { date } from "@/lib/format";

function Src({ s }: { s: string }) {
  return <span className="text-muted-foreground ml-1 font-mono text-[11px]">[{sourceRef(s).label}]</span>;
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      {items.length ? (
        <ul className="list-disc pl-5 text-sm">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">—</p>
      )}
    </div>
  );
}

function Body({ r }: { r: AnalystReport }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{r.business_model}</p>
      <div>
        <h3 className="text-sm font-medium">Motores de ingresos</h3>
        <ul className="list-disc pl-5 text-sm">
          {r.revenue_drivers.map((d, i) => (
            <li key={i}>
              {d.driver} <span className="text-muted-foreground">({d.share_hint})</span>
              <Src s={d.source} />
            </li>
          ))}
        </ul>
      </div>
      <p className="text-sm">
        <span className="font-medium">Ventaja competitiva:</span> {r.moat.type} — {r.moat.evidence} (durabilidad {LEVEL_LABEL[r.moat.durability]})
        <Src s={r.moat.source} />
      </p>
      <div>
        <h3 className="text-sm font-medium">Riesgos clave (Item 1A, comparado con el año anterior)</h3>
        <ul className="list-disc pl-5 text-sm">
          {r.key_risks.map((k, i) => (
            <li key={i}>
              {k.new_vs_prior_year && <span className="mr-1 rounded bg-warn-soft px-1 text-[11px] font-medium text-warn">nuevo</span>}
              {k.risk} <span className="text-muted-foreground">(gravedad {LEVEL_LABEL[k.severity]})</span>
              <Src s={k.source} />
            </li>
          ))}
        </ul>
      </div>
      <p className="text-sm">
        <span className="font-medium">Último trimestre ({GUIDANCE_LABEL[r.last_quarter.guidance_change]}):</span> {r.last_quarter.summary}
        <Src s={r.last_quarter.source} />
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <List title="Argumentos a favor" items={r.bull_case} />
        <List title="Argumentos en contra" items={r.bear_case} />
        <List title="Qué invalidaría la tesis" items={r.thesis_invalidators} />
        <List title="Señales de alerta" items={r.red_flags} />
      </div>
      <p className="text-muted-foreground text-xs">Confianza del modelo: {LEVEL_LABEL[r.confidence]}.</p>
    </div>
  );
}

export function AnalystCard({ row }: { row: LlmRow | null }) {
  if (!row) return <p className="text-muted-foreground text-sm">Sin análisis: se genera para candidatos y posiciones cuando hay una presentación nueva.</p>;
  return (
    <div className="flex flex-col gap-2">
      {row.report ? <Body r={row.report} /> : <p className="text-sm">Análisis no disponible.</p>}
      <p className="text-muted-foreground text-xs">
        Resumen generado por un modelo de lenguaje ({row.model}, {row.prompt_version}) el {date(row.created_at)} a partir de {row.accession_nos.length} presentaciones de EDGAR. Solo contexto cualitativo: no interviene en la estrategia ni es una recomendación.
      </p>
    </div>
  );
}
