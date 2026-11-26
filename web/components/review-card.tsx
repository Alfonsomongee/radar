import { Section } from "@/components/ui-bits";
import { dateShort } from "@/lib/format";
import { KIND_LABEL, type ReviewRow, SEVERITY_LABEL, reviewHeadline, sortedObjections, sourceTitle } from "@/lib/review";

const TONE = { high: "text-loss", medium: "text-warn", low: "text-muted-foreground" } as const;

/** Devil's-advocate review of the latest signal of a company (ADR-0016). Informative only (O4). */
export function ReviewCard({ row }: { row: ReviewRow }) {
  const r = row.review;
  return (
    <Section title="Revisión crítica de la señal (IA)" aside={`señal del ${dateShort(row.as_of)} · ${row.model}`}>
      {!r ? (
        <p className="text-muted-foreground text-sm">La revisión no se pudo completar: {row.error ?? "sin detalle"}.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <span className="font-medium">{reviewHeadline(r)}.</span> {r.strongest}
          </p>
          {r.objections.length > 0 && (
            <ul className="flex flex-col">
              {sortedObjections(r).map((o, i) => (
                <li key={i} className="flex flex-col gap-0.5 border-b py-2 text-sm last:border-b-0">
                  <span>
                    <span className={`font-medium ${TONE[o.severity]}`}>{SEVERITY_LABEL[o.severity]}</span>
                    <span className="text-muted-foreground"> · {KIND_LABEL[o.kind] ?? o.kind}</span>
                  </span>
                  <span>{o.objection}</span>
                  <span className="text-muted-foreground text-xs">Fuente: {sourceTitle(row, o.source)}</span>
                </li>
              ))}
            </ul>
          )}
          {r.checks_before_executing.length > 0 && (
            <div className="text-sm">
              <p className="text-muted-foreground">Comprobar antes de ejecutar:</p>
              <ul className="list-disc pl-5">
                {r.checks_before_executing.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Un modelo de lenguaje busca razones para <em>no</em> comprar en el último 10-Q, los 8-K recientes, las noticias y los avisos del radar. No cambia la señal: si decides no ejecutarla, anota el motivo en el diario (O4). Comprueba siempre la fuente; el modelo puede equivocarse.
      </p>
    </Section>
  );
}
