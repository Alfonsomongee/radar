import { SubmitButton } from "@/components/submit-button";
import { sourceLabel } from "@/lib/llm/labels";
import type { ExplanationRow } from "@/lib/wealth/data";
import { explainAnalysis } from "@/app/(app)/patrimonio/analizador/actions";

type Report = {
  verdict_echo: string; summary: string; factors: { factor: string; source: string }[]; watch: string[]; disagreement: { disagrees: boolean; reason: string }; confidence: string;
  analysis?: string; tensions?: { point: string; sources: string[] }[]; triggers?: { trigger: string; source: string }[]; evidence?: { point: string; source: string }[]; checks?: string[];
};

const CONFIDENCE: Record<string, string> = { low: "baja", medium: "media", high: "alta" };

/** The cited fact, named in plain words; the internal id stays in the tooltip so every claim can still be traced. */
function Source({ id }: { id: string }) {
  return (
    <span title={id} className="bg-muted text-muted-foreground ml-1 inline-block rounded px-1.5 py-0.5 align-middle text-[11px]">
      {sourceLabel(id)}
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-xs font-semibold">{title}</h4>
      {children}
    </div>
  );
}

/** LLM explanation of a stored verdict (ANALYZER §6). It explains; it never changes the verdict. */
export function WealthExplanation({ analysisId, rows, returnTo = "/patrimonio/analizador" }: { analysisId: string; rows: ExplanationRow[]; returnTo?: string }) {
  const ok = rows.find((e) => e.report);
  const r = ok?.report as Report | null | undefined;
  const failed = !ok && rows[0]?.error;
  // Reports written before the rewrite may lack the optional sections or use one line break between paragraphs.
  const paragraphs = (r?.analysis ?? "").split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="mt-2 flex flex-col gap-3 rounded-md border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Explicación (IA)</span>
        <div className="flex items-center gap-2">
          <form action={explainAnalysis}>
            <input type="hidden" name="analysis_id" value={analysisId} />
            <input type="hidden" name="return_to" value={returnTo} />
            <SubmitButton pending="Explicando" className="h-8 rounded-md border px-3 text-xs disabled:opacity-60">
              {ok ? "Volver a explicar" : "Explicar"}
            </SubmitButton>
          </form>
          <form action={explainAnalysis}>
            <input type="hidden" name="analysis_id" value={analysisId} />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="depth" value="deep" />
            <SubmitButton pending="Pensando a fondo (hasta 2-3 minutos)" title="Modelo de razonamiento de DeepSeek (de pago, dentro del presupuesto mensual): lee más datos, contrasta y razona antes de responder" className="bg-foreground text-background h-8 rounded-md px-3 text-xs disabled:opacity-60">
              Explicar a fondo
            </SubmitButton>
          </form>
        </div>
      </div>
      {r ? (
        <>
          <p className="bg-muted/50 rounded-md p-3 leading-relaxed">{r.summary}</p>
          {paragraphs.length > 0 && (
            <Section title="Qué está pasando">
              <div className="flex flex-col gap-2 leading-relaxed">
                {paragraphs.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </Section>
          )}
          {r.factors.length > 0 && (
            <Section title="Lo que más pesa">
              <ul className="list-disc space-y-1 pl-5">
                {r.factors.map((f, i) => (
                  <li key={i}>
                    {f.factor}
                    <Source id={f.source} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {r.tensions && r.tensions.length > 0 && (
            <Section title="Lo que parece no cuadrar">
              <ul className="list-disc space-y-1 pl-5">
                {r.tensions.map((t, i) => (
                  <li key={i}>
                    {t.point}
                    {t.sources.map((s) => (
                      <Source key={s} id={s} />
                    ))}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {r.evidence && r.evidence.length > 0 && (
            <Section title="Qué dice la investigación">
              <ul className="list-disc space-y-1 pl-5">
                {r.evidence.map((t, i) => (
                  <li key={i}>{t.point}</li>
                ))}
              </ul>
              <p className="text-muted-foreground text-xs">Son promedios de estudios sobre carteras o mercados, con muestras y horizontes distintos; no predicen este activo.</p>
            </Section>
          )}
          {r.triggers && r.triggers.length > 0 && (
            <Section title="Qué haría cambiar la lectura del motor">
              <ul className="list-disc space-y-1 pl-5">
                {r.triggers.map((t, i) => (
                  <li key={i}>
                    {t.trigger}
                    <Source id={t.source} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {r.watch.length > 0 && (
            <Section title="Qué vigilar">
              <ul className="list-disc space-y-1 pl-5">
                {r.watch.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Section>
          )}
          {r.disagreement.disagrees && (
            <p className="rounded border border-amber-600 p-2 text-amber-700">
              <strong>Opinión del modelo (no cambia el veredicto):</strong> {r.disagreement.reason}
            </p>
          )}
          {r.checks && r.checks.length > 0 && (
            <details className="text-muted-foreground text-xs">
              <summary className="cursor-pointer">Algunas cifras no se han podido comprobar ({r.checks.length})</summary>
              <p className="mt-1">El modelo ha citado números que no aparecen en el dato al que remite. Conviene mirarlos antes de fiarte de ellos: {r.checks.join(" · ")}</p>
            </details>
          )}
          <p className="text-muted-foreground text-xs">
            Confianza {CONFIDENCE[r.confidence] ?? r.confidence} · {ok?.model} · {ok?.created_at.slice(0, 16).replace("T", " ")} · el veredicto lo calcula el motor; el modelo solo lo explica y no recomienda comprar ni vender.
          </p>
        </>
      ) : failed ? (
        <p className="text-amber-700">Sin explicación disponible: {failed}. El veredicto del motor no cambia.</p>
      ) : (
        <p className="text-muted-foreground text-xs">Aún sin explicar. Cada explicación usa el modelo gratuito primero y cuenta contra el tope diario y el presupuesto mensual.</p>
      )}
    </div>
  );
}
