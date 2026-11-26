import type { IntegralRow } from "@/lib/data";
import { date } from "@/lib/format";
import type { Evidence, IntegralReport } from "@/lib/llm/integral";

const LEVEL: Record<string, string> = { low: "baja", medium: "media", high: "alta" };

function Value({ v }: { v: string | number | boolean | null | undefined }) {
  return <>{v === null || v === undefined ? "sin dato" : typeof v === "string" ? v : String(v)}</>;
}

/** Each cited fact id is shown with the value the model saw, so every claim can be checked. */
function Evi({ items, facts }: { items: Evidence[]; facts: IntegralRow["facts"] }) {
  return (
    <ul className="list-disc pl-5 text-sm">
      {items.map((e, i) => (
        <li key={i}>
          {e.point}
          <span className="text-muted-foreground ml-1 font-mono text-[11px]">
            [{e.source} = <Value v={facts[e.source]} />]
          </span>
        </li>
      ))}
    </ul>
  );
}

function Block({ title, reading, evidence, facts }: { title: string; reading: string; evidence: Evidence[]; facts: IntegralRow["facts"] }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-sm">{reading}</p>
      <Evi items={evidence} facts={facts} />
    </div>
  );
}

function Report({ r, facts }: { r: IntegralReport; facts: IntegralRow["facts"] }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{r.summary}</p>
      <div className="grid gap-4 md:grid-cols-3">
        <Block title="Técnico" reading={r.technical.reading} evidence={r.technical.evidence} facts={facts} />
        <Block title="Fundamental" reading={r.fundamental.reading} evidence={r.fundamental.evidence} facts={facts} />
        <Block title="Radar (puntuación y reglas)" reading={r.radar.reading} evidence={r.radar.evidence} facts={facts} />
      </div>
      <p className="text-sm">
        <span className="font-medium">{r.coherence.aligned ? "Técnico y fundamental coinciden" : "Técnico y fundamental no coinciden"}:</span> {r.coherence.comment}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-medium">Puntos fuertes</h3>
          <Evi items={r.strengths} facts={facts} />
        </div>
        <div>
          <h3 className="text-sm font-medium">Riesgos</h3>
          <Evi items={r.risks} facts={facts} />
        </div>
        <div>
          <h3 className="text-sm font-medium">Qué vigilar</h3>
          <ul className="list-disc pl-5 text-sm">
            {r.watch.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-medium">Lo que los datos no permiten juzgar</h3>
          {r.data_gaps.length ? (
            <ul className="list-disc pl-5 text-sm">
              {r.data_gaps.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">—</p>
          )}
        </div>
      </div>
      {r.checks && r.checks.length > 0 && (
        <p className="rounded border border-warn p-2 text-xs text-warn">
          <strong>Cifras por verificar:</strong> el modelo cita números que no aparecen en el dato que enlaza. {r.checks.join(" · ")}
        </p>
      )}
      <p className="text-muted-foreground text-xs">Confianza del modelo: {LEVEL[r.confidence]}.</p>
    </div>
  );
}

/** Newest successful analysis; if the newest attempt failed, say so above it. */
export function IntegralCard({ rows }: { rows: IntegralRow[] }) {
  const good = rows.find((r) => r.report);
  const newest = rows[0];
  const failed = newest && !newest.report;
  return (
    <div className="flex flex-col gap-3">
      {failed && <p className="rounded-md border border-warn p-3 text-sm text-warn">El último intento ({date(newest.created_at)}) falló: {newest.error ?? "sin detalle"}</p>}
      {good?.report ? (
        <>
          <Report r={good.report} facts={good.facts} />
          <p className="text-muted-foreground text-xs">
            Generado el {date(good.created_at)} con {good.model} ({good.prompt_version}) a partir de {Object.keys(good.facts).length} datos extraídos (técnicos, del radar, fundamentales, eventos, noticias y el último resumen de EDGAR). Es una lectura de los datos, no una recomendación ni un precio objetivo, y no interviene en la estrategia.
          </p>
        </>
      ) : (
        !failed && <p className="text-muted-foreground text-sm">Aún no hay análisis integral de esta empresa. Pulsa «Analizar ahora» cuando quieras.</p>
      )}
    </div>
  );
}
