import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { WealthExplanation } from "@/components/wealth-explanation";
import { Section, Stat, Table, Td } from "@/components/ui-bits";
import { sellEpisodes } from "@/lib/wealth/analyzer/episodes";
import { type MeasuredAnalysis, measure, type Pt, toEur } from "@/lib/wealth/analyzer/outcomes";
import { PARAMS } from "@/lib/wealth/analyzer/params";
import * as wealth from "@/lib/wealth/data";
import { closeDates } from "@/lib/wealth/ledger";
import { analyzeAll } from "./actions";

export const maxDuration = 300;

const VERDICT_CLS: Record<string, string> = {
  VENDER: "bg-loss-soft text-loss",
  REDUCIR: "bg-warn-soft text-warn",
  VIGILAR: "bg-warn-soft text-foreground",
  REVISAR: "bg-warn-soft text-warn",
  APORTAR_AQUI: "bg-foreground text-background",
  MANTENER: "bg-gain-soft text-gain",
};
const PROFILE_LABEL: Record<string, string> = { nucleo: "Núcleo", radar: "Radar", libre: "Libre" };
const COMPONENT_LABEL: Record<string, string> = { extension: "Extensión", agotamiento: "Agotamiento", ruptura: "Ruptura", fundamentales: "Fundamentales", sentimiento: "Sentimiento" };
const f1 = (x: number | null | undefined) => (x === null || x === undefined ? "—" : x.toFixed(1));

type RuleRow = { component: string; rule: string; value: number | boolean | null; points: number | null; max: number; threshold: string };

export default async function AnalyzerPage({ searchParams }: PageProps<"/patrimonio/analizador">) {
  const sp = await searchParams;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  const [instruments, rows, txs] = await Promise.all([wealth.instruments(), wealth.analyses(), wealth.transactions()]);
  const closedOn = closeDates(txs); // a closed position ends its sell episode
  const name = (id: string) => {
    const i = instruments.find((x) => x.id === id);
    return i ? (i.ticker ?? i.name) : id;
  };
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.instrument_id)) latest.set(r.instrument_id, r); // rows are newest first
  const expl = await wealth.explanations([...latest.values()].map((r) => r.id));
  // One analysis per position and data date (rows are newest first, so the latest of a day wins): pressing ANALIZAR twice must not count twice.
  const seen = new Set<string>();
  const measured: MeasuredAnalysis[] = [];
  for (const r of rows) {
    if (r.profile === "nucleo") continue;
    const key = `${r.instrument_id}|${r.as_of}`;
    if (seen.has(key)) continue;
    seen.add(key);
    measured.push({ position: r.instrument_id, date: r.as_of, verdict: r.verdict, profile: r.profile });
  }
  const episodes = sellEpisodes(measured, closedOn);
  const need = PARAMS.tracking.review_min_sell_episodes;

  // Price series in EUR of the measured positions and of the benchmark (SPY), converted with the ECB EURUSD.
  const fxIns = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const spy = instruments.find((i) => i.kind === "efectivo" && i.ticker === "SPY");
  const ids = [...new Set(measured.map((m) => m.position))];
  const [fxHist, spyHist, ...hist] = measured.length
    ? await Promise.all([fxIns ? wealth.priceHistory(fxIns.id) : Promise.resolve([]), spy ? wealth.priceHistory(spy.id) : Promise.resolve([]), ...ids.map((id) => wealth.priceHistory(id))])
    : [[], [], ...ids.map(() => [])];
  const eurusd: Pt[] = fxHist.map((p) => ({ date: p.date, price: Number(p.price) }));
  const eur = (h: typeof spyHist) => toEur(h.map((p) => ({ date: p.date, price: Number(p.price), currency: p.currency })), eurusd);
  const series = new Map<string, Pt[]>(ids.map((id, i) => [id, eur(hist[i] ?? [])]));
  const outcome = measure(measured, series, eur(spyHist), closedOn);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Analizador</h1>
        <div className="flex items-center gap-2">
          <Link href="/patrimonio" className="text-muted-foreground text-sm underline-offset-2 hover:underline">
            ← Patrimonio
          </Link>
          <form action={analyzeAll}>
            <SubmitButton pending="Analizando" className="bg-foreground text-background h-9 rounded-md px-3 text-sm disabled:opacity-60">
              ANALIZAR
            </SubmitButton>
          </form>
        </div>
      </div>
      {msg && (
        <p role="status" className={`rounded-md border p-3 text-sm ${/no se pudo|aviso/i.test(msg) ? "border-warn text-warn" : "border-gain text-gain"}`}>
          {msg}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        Orientativo, solo seguimiento: el veredicto lo calcula un motor de reglas determinista ({PARAMS.version}, <strong>{PARAMS.status}</strong>: umbrales sin calibrar) y no es asesoramiento ni ejecuta órdenes. Cada análisis queda guardado y no se puede modificar.
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Posiciones analizadas" value={latest.size} />
        <Stat label="Análisis guardados" value={rows.length} />
        <Stat label="Episodios VENDER" value={episodes.length} hint={`el contraste frente al azar exige ${need} con 13 semanas cumplidas`} />
        <Stat
          label="Medición"
          value={outcome.contrast ? `${outcome.contrast.k} de ${outcome.contrast.n}` : "sin datos"}
          hint={outcome.contrast ? `VENDER que acertó a 13 semanas (p = ${outcome.contrast.p.toFixed(3)})` : "aún no hay episodios VENDER con 13 semanas cumplidas"}
        />
      </div>

      <Section title="Última lectura por posición">
        <Table head={["Activo", "Perfil", "Veredicto", "Puntuación", "Datos a", "Analizado"]} empty="Aún no hay análisis. Pulsa ANALIZAR.">
          {[...latest.values()].map((r) => (
            <tr key={r.id}>
              <Td>{name(r.instrument_id)}</Td>
              <Td>{PROFILE_LABEL[r.profile] ?? r.profile}</Td>
              <Td>
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${VERDICT_CLS[r.verdict] ?? "bg-muted"}`}>{r.verdict.replace("_", " ")}</span>
              </Td>
              <Td>{r.score === null ? "—" : `${f1(Number(r.score))} / 100`}</Td>
              <Td>{r.as_of}</Td>
              <Td>{r.created_at.slice(0, 16).replace("T", " ")}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Measurement m={outcome} />

      {[...latest.values()].map((r) => {
        const d = r.detail as { rules?: RuleRow[]; noData?: string[]; byComponent?: Record<string, number>; denominator?: number; why?: string; rule?: string | null; weightPct?: number; deviationPp?: number | null; coverage?: string };
        return (
          <Section key={r.id} title={`${name(r.instrument_id)} · ${PROFILE_LABEL[r.profile] ?? r.profile} · ${r.verdict.replace("_", " ")}`}>
            {r.profile === "nucleo" ? (
              <p className="text-sm">
                {d.rule ? `[${d.rule}] ` : ""}
                {d.why} · peso en el núcleo {f1(d.weightPct)} %{d.deviationPp !== null && d.deviationPp !== undefined ? ` · desviación ${d.deviationPp > 0 ? "+" : ""}${f1(d.deviationPp)} pp` : ""}
              </p>
            ) : r.profile === "radar" ? (
              <RadarDetail d={r.detail as RadarDetailData} />
            ) : (
              <>
                <p className="text-muted-foreground text-xs">
                  Puntos {f1(Object.values(d.byComponent ?? {}).reduce((s, x) => s + x, 0))} de {d.denominator} ·{" "}
                  {Object.entries(d.byComponent ?? {})
                    .map(([k, v]) => `${COMPONENT_LABEL[k] ?? k} ${f1(v)}`)
                    .join(" · ")}
                  {d.coverage === "close" ? " · solo precios de cierre (las reglas de máximos/mínimos y volumen quedan «sin dato»)" : ""}
                </p>
                <details>
                  <summary className="cursor-pointer text-sm">Ver las {d.rules?.length ?? 0} reglas</summary>
                  <Table head={["Componente", "Regla", "Valor", "Umbral", "Puntos"]}>
                    {(d.rules ?? []).map((x) => (
                      <tr key={`${x.component}.${x.rule}`} className={x.points === null ? "text-muted-foreground" : ""}>
                        <Td>{COMPONENT_LABEL[x.component] ?? x.component}</Td>
                        <Td>{x.rule}</Td>
                        <Td>{x.value === null ? "sin dato" : typeof x.value === "boolean" ? (x.value ? "sí" : "no") : x.value.toFixed(3)}</Td>
                        <Td>{x.threshold}</Td>
                        <Td>{x.points === null ? "—" : `${f1(x.points)} / ${x.max}`}</Td>
                      </tr>
                    ))}
                  </Table>
                </details>
              </>
            )}
            <WealthExplanation analysisId={r.id} rows={expl.filter((e) => e.analysis_id === r.id)} />
          </Section>
        );
      })}
    </>
  );
}

const VERDICT_ROW = ["VENDER", "REDUCIR", "MANTENER"];
const pp = (x: number | null) => (x === null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}`);

/** Verdict measurement (ANALYZER §7): k of n by horizon, against SPY in EUR. Derived on every load; nothing is stored. */
function Measurement({ m }: { m: ReturnType<typeof measure> }) {
  const c = m.contrast;
  const rows = [...m.rows].sort((a, b) => a.profile.localeCompare(b.profile) || VERDICT_ROW.indexOf(a.verdict) - VERDICT_ROW.indexOf(b.verdict) || a.weeks - b.weeks);
  return (
    <Section title="Medición de los veredictos">
      <p className="text-muted-foreground text-xs">
        Cada episodio se mide desde su primer día (varios VENDER seguidos son uno). Acierto de VENDER / REDUCIR: el activo rinde menos que el SPY, ambos en EUR. En MANTENER es solo una distribución, no un acierto. Orientativo: método provisional.
      </p>
      {m.pending.map((p) => (
        <p key={p} className="rounded-md border border-warn p-2 text-xs text-warn">
          {p}
        </p>
      ))}
      {c && (
        <p className={`rounded-md border p-3 text-sm ${c.underReview ? "border-warn text-warn" : ""}`}>
          VENDER a 13 semanas: <strong>{c.k} de {c.n}</strong> episodios maduros acertaron; el azar acertaría {(c.baseRate * 100).toFixed(0)} % (tasa base de 3 años del propio activo). Contraste binomial unilateral: p = {c.p.toFixed(3)}.{" "}
          {!c.ready ? `Aún no concluye: hacen falta ${c.needed} episodios maduros (hay ${c.n}).` : c.underReview ? "Reglas en revisión: con esta muestra no se distingue del azar." : "Distinto del azar con esta muestra."}
        </p>
      )}
      <Table head={["Perfil", "Veredicto", "Semanas", "Episodios", "Maduros", "k de n", "Exceso vs SPY (pp)", "MFE %", "MAE %"]} empty="Sin episodios que medir todavía.">
        {rows.map((r) => (
          <tr key={`${r.profile}.${r.verdict}.${r.weeks}`} className={r.mature === 0 ? "text-muted-foreground" : ""}>
            <Td>{PROFILE_LABEL[r.profile] ?? r.profile}</Td>
            <Td>{r.verdict}</Td>
            <Td>{r.weeks}</Td>
            <Td>{r.episodes}</Td>
            <Td>{r.mature}</Td>
            <Td>{r.verdict === "MANTENER" ? "—" : `${r.hits} de ${r.mature}`}</Td>
            <Td>{pp(r.avgExcessPp)}</Td>
            <Td>{f1(r.avgMfePct)}</Td>
            <Td>{f1(r.avgMaePct)}</Td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

type RadarDetailData = { rule?: string | null; fired?: string[]; closedInRadar?: boolean; proximities?: Record<string, number>; nearTrigger?: { rule: string; proximity: number }[]; notes?: string[]; dataDates?: { prices?: string; scores?: string | null } };
const X_LABEL: Record<string, string> = { X1: "X1 stop", X4: "X4 resultados", X5: "X5 fundamental", X6: "X6 convicción", X7: "X7 tendencia", X8: "X8 tiempo" };

/** RADAR profile: the exit state is READ from what the radar stored; the analyzer does not recompute X1–X8. */
function RadarDetail({ d }: { d: RadarDetailData }) {
  const prox = Object.entries(d.proximities ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        {d.fired?.length ? `Reglas disparadas en el radar: ${d.fired.join(", ")}${d.rule ? ` (manda ${d.rule})` : ""}.` : "El radar no ha disparado ninguna regla de salida."}
        {d.closedInRadar ? " La posición figura cerrada en el radar." : ""}
      </p>
      {prox.length > 0 && (
        <Table head={["Regla", "Cercanía (0–1)"]}>
          {prox.map(([k, v]) => (
            <tr key={k}>
              <Td>{X_LABEL[k] ?? k}</Td>
              <Td>{v.toFixed(2)}</Td>
            </tr>
          ))}
        </Table>
      )}
      {d.nearTrigger && d.nearTrigger.length > 0 && <p className="text-warn text-xs">Cerca de saltar: {d.nearTrigger.map((n) => `${n.rule} (${n.proximity.toFixed(2)})`).join(" · ")}. Es informativo: no cambia el veredicto.</p>}
      {d.notes && d.notes.length > 0 && <p className="text-muted-foreground text-xs">Sin dato: {d.notes.join(" · ")}</p>}
      <p className="text-muted-foreground text-xs">Estado leído del radar (precios a {d.dataDates?.prices ?? "—"}, puntuaciones a {d.dataDates?.scores ?? "sin fila reciente"}); el analizador no recalcula X1–X8 ni propone AÑADIR.</p>
    </div>
  );
}
