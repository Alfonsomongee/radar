import { LineChart } from "@/components/line-chart";
import { basketLegs, basketReturns, curveReturns, MIN_ATTRIBUTION_WEEKS } from "@/lib/attribution";
import { exposure, type Exposure, FACTORS as FF, FACTOR_LABEL as FF_LABEL, tilts, weeklyFactors } from "@/lib/factors";
import { COST_HORIZON, type FilterCost, filterCosts, MIN_SAMPLE } from "@/lib/filter-cost";
import { CALIBRATION_HORIZON, MIN_CALIBRATION, signalQuality } from "@/lib/signal-quality";
import { blockText } from "@/lib/signal-view";
import { EXIT_LABEL } from "@/lib/strategy";
import { Section, Stat, Table, Td } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { modelCurve } from "@/lib/equity";
import { addDays, eur, num, pct, usd } from "@/lib/format";
import { FACTOR_LABEL, FACTORS, forwardReturns, IC_HORIZON_WEEKS, IC_WINDOW_WEEKS, icWeek, summarizeIc } from "@/lib/ic";
import { byHorizon, REVIEW, type Summary, summarize } from "@/lib/performance";
import { summarize as book } from "@/lib/portfolio";
import { realCurve } from "@/lib/real-curve";
import { benchmarkCurve } from "@/lib/wealth/benchmark";
import { EmptyState, KeyValue } from "@/components/ui/data";

function SummaryStats({ s }: { s: Summary }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-7">
      <Stat label="Señales" value={s.signals} />
      <Stat label="Tasa de activación" value={pct(s.triggerRate)} hint={`${s.triggered} de ${s.resolved} resueltas`} />
      <Stat label="Cerradas" value={s.closed} />
      <Stat label="Tasa de acierto" value={pct(s.winRate)} />
      <Stat label="Esperanza" value={s.expectancyR === null ? "—" : `${num(s.expectancyR, 2)} R`} />
      <Stat label="Profit factor" value={num(s.profitFactor, 2)} />
      <Stat label="Deslizamiento medio" value={pct(s.avgSlippage, 2)} hint="ejecución frente a activación" />
    </div>
  );
}

const VERDICT: Record<NonNullable<FilterCost["verdict"]>, string> = {
  insuficiente: `muestra insuficiente (< ${MIN_SAMPLE})`,
  cuesta: "las bloqueadas lo hicieron mejor: el filtro cuesta",
  protege: "las bloqueadas lo hicieron peor: el filtro protege",
  "sin diferencia": "sin diferencia clara",
};

/** Session dates that close each week (Fridays, plus the last session). */
const weekEnds = (dates: string[]) => dates.filter((d, i, a) => i === a.length - 1 || new Date(`${d}T00:00:00Z`).getUTCDay() === 5);

function ExposureRow({ label, e }: { label: string; e: Exposure | null }) {
  if (!e) return null;
  return (
    <tr>
      <Td>{label}</Td>
      <Td>{e.weeks}</Td>
      <Td>
        {pct((1 + e.alphaWeekly) ** 52 - 1)} <span className="text-muted-foreground text-xs">t {num(e.alphaT, 1)}</span>
      </Td>
      {FF.map((k) => (
        <Td key={k}>
          {num(e.loadings[k], 2)} <span className="text-muted-foreground text-xs">t {num(e.t[k], 1)}</span>
        </Td>
      ))}
      <Td>{pct(e.r2)}</Td>
    </tr>
  );
}

/** Weekly IC of ConvictionScore and each block against the forward return (STRATEGY §11). */
async function liveIc() {
  const today = new Date().toISOString().slice(0, 10);
  const mature = (await data.weekDates()).filter((w) => addDays(w, IC_HORIZON_WEEKS * 7) <= today).slice(0, IC_WINDOW_WEEKS);
  const weeks = await Promise.all(
    mature.map(async (w) => {
      const sc = await data.scoresAt(w);
      const elig = sc.filter((s) => s.eligible).map((s) => s.symbol);
      const [p0, p1] = await Promise.all([data.closesOn(elig, w), data.closesOn(elig, addDays(w, IC_HORIZON_WEEKS * 7))]);
      return icWeek(w, sc, forwardReturns(p0, p1));
    }),
  );
  return weeks.reverse(); // oldest first
}

export default async function PerformancePage() {
  // Independent reads start together; each later step waits only for what it needs.
  const icRowsP = liveIc();
  const trialsP = data.trialCounts();
  const sigsP = data.signals({});
  const posP = data.positions();
  // Awaited below; if an earlier step throws first, its rejection must not go unhandled.
  for (const p of [icRowsP, trialsP]) p.catch(() => undefined);
  const [sigs, pos] = await Promise.all([sigsP, posP]);
  const ids = sigs.map((s) => s.id);
  const [evs, outs, fl] = await Promise.all([data.events(ids), data.outcomes(ids), data.fills(pos.map((p) => p.id))]);
  const versions = [...new Set(sigs.map((s) => s.strategy_version))].sort().reverse();
  const triggered = sigs.filter((s) => s.blocked_by === null && evs.some((e) => e.signal_id === s.id && e.type === "TRIGGERED"));
  const firstFill = evs.filter((e) => e.type === "TRIGGERED").map((e) => e.ts.slice(0, 10)).sort()[0];
  const realized = pos.reduce((a, p) => a + book(fl.filter((f) => f.position_id === p.id)).realizedEur, 0);
  const closedReal = pos.filter((p) => p.status === "closed").length;
  // Real executions valued at each weekly close, against the same money in SPY (USD).
  const symOf = new Map(pos.map((p) => [p.id, p.symbol]));
  const realFills = fl.flatMap((f) => (symOf.has(f.position_id) ? [{ symbol: symOf.get(f.position_id) as string, ts: f.ts, side: f.side, qty: Number(f.qty), price: Number(f.price), fees: Number(f.fees) }] : []));
  const firstReal = realFills.map((f) => f.ts.slice(0, 10)).sort()[0];
  // Factor attribution (US FF5 + momentum): equal-weight basket of the triggered model signals,
  // and the real executions. The French library lags about a month: recent weeks drop out.
  const legs = basketLegs(sigs, evs);
  const legFrom = legs.map((l) => l.fillDay).sort()[0];
  const [curveCloses, realCloses, legCloses] = await Promise.all([
    firstFill ? data.closes([...new Set([...triggered.map((s) => s.symbol), "SPY"])], firstFill) : Promise.resolve({} as Awaited<ReturnType<typeof data.closes>>),
    firstReal ? data.closes([...new Set([...realFills.map((f) => f.symbol), "SPY"])], addDays(firstReal, -7)) : Promise.resolve({} as Awaited<ReturnType<typeof data.closes>>),
    legFrom ? data.closes([...new Set([...legs.map((l) => l.symbol), "SPY"])], addDays(legFrom, -7)) : Promise.resolve({} as Awaited<ReturnType<typeof data.closes>>),
  ]);
  const sessions = (curveCloses.SPY ?? []).map((c) => c.date);
  const fridays = weekEnds((realCloses.SPY ?? []).map((c) => c.date));
  const real = realCurve(realFills, realCloses, fridays);
  const legWeeks = weekEnds((legCloses.SPY ?? []).map((c) => c.date));
  const ffFrom = [legFrom, real[0]?.date].filter((d): d is string => !!d).sort()[0];
  const [ff, icRows, trials] = await Promise.all([ffFrom ? data.factorDays("us", addDays(ffFrom, -14)) : Promise.resolve([]), icRowsP, trialsP]);
  const modelExp = legWeeks.length > 1 ? exposure(basketReturns(legs, legCloses, legWeeks), weeklyFactors(ff, legWeeks), MIN_ATTRIBUTION_WEEKS) : null;
  const realExp = real.length > 1 ? exposure(curveReturns(real), weeklyFactors(ff, real.map((p) => p.date)), MIN_ATTRIBUTION_WEEKS) : null;
  const realSpy = benchmarkCurve(real, (realCloses.SPY ?? []).map((c) => ({ date: c.date, price: c.close })));
  const realEnd = real[real.length - 1];
  const spyEnd = realSpy[realSpy.length - 1];

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Rendimiento</h1>
      {versions.length === 0 && <p className="text-muted-foreground text-sm">Todavía no hay señales registradas.</p>}
      {versions.map((v) => {
        const model = sigs.filter((s) => s.strategy_version === v && s.blocked_by === null);
        const shadows = sigs.filter((s) => s.strategy_version === v && s.blocked_by !== null);
        const sm = summarize(model, evs);
        const ss = summarize(shadows, evs);
        const ids = new Set(model.map((s) => s.id));
        const rows = byHorizon(outs.filter((o) => ids.has(o.signal_id)));
        const curve = modelCurve(model, evs, curveCloses, sessions);
        const q = signalQuality(model, evs, outs);
        return (
          <div key={v} className="flex flex-col gap-6">
            {sm.inReview && (
              <p className="rounded-md border border-loss p-3 text-sm text-loss">
                Estrategia {v} <b>en revisión</b> (STRATEGY §11): esperanza &lt; {REVIEW.maxExpectancyR} R con ≥ {REVIEW.minClosedSignals} señales cerradas. Sin entradas nuevas hasta ADR.
              </p>
            )}
            <Section title={`Cartera modelo · ${v}`}>
              <SummaryStats s={sm} />
              <p className="text-muted-foreground text-xs">
                Revisión obligatoria a las {REVIEW.minClosedSignals} señales cerradas ({sm.closed} de {REVIEW.minClosedSignals}).
              </p>
            </Section>
            <Section title="Curva de la cartera modelo (R acumuladas) y drawdown">
              {curve.points.length === 0 ? (
                <p className="text-muted-foreground text-sm">Todavía no hay ninguna señal operable activada.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Stat label="R acumuladas" value={`${num(curve.points.at(-1)?.value ?? null, 2)} R`} hint="realizadas + abiertas a mercado" />
                    <Stat label="Drawdown máximo" value={`${num(curve.maxDrawdownR, 2)} R`} hint="desde el máximo (parte de 0)" />
                    <Stat label="Exposición media" value={num(curve.avgOpen, 1)} hint="posiciones abiertas por sesión" />
                    <Stat label="Abiertas ahora" value={curve.openNow} />
                  </div>
                  <LineChart lines={[{ title: "R", color: "ink", points: curve.points }]} levels={[0]} />
                </>
              )}
            </Section>
            <Section title="Rentabilidad por horizonte (serie TR, media por señal)">
              <Table head={["Sesiones", "Señales", "USD", "vs SPY (USD)", "vs sector (USD)", "EUR", "vs SPY (EUR)", "MFE (R)", "MAE (R)"]}>
                {rows.map((r) => (
                  <tr key={r.horizon}>
                    <Td>{r.horizon}</Td>
                    <Td>{r.n}</Td>
                    <Td>{pct(r.retUsd)}</Td>
                    <Td>{pct(r.vsSpyUsd)}</Td>
                    <Td>{pct(r.vsSectorUsd)}</Td>
                    <Td>{pct(r.retEur)}</Td>
                    <Td>{pct(r.vsSpyEur)}</Td>
                    <Td>{num(r.mfeR, 2)}</Td>
                    <Td>{num(r.maeR, 2)}</Td>
                  </tr>
                ))}
              </Table>
            </Section>
            <Section title={`Calidad de las señales · ${v}`} aside={<span>{q.closed} cerradas</span>}>
              {q.closed === 0 ? (
                <p className="text-muted-foreground text-sm">Aparece cuando se cierre la primera señal operable: resultado en R, cuánto se gana y se pierde de media, cuánto dura cada operación y por qué regla se sale.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
                    <Stat label="Ganancia media" value={q.avgWinR === null ? "—" : `${num(q.avgWinR, 2)} R`} />
                    <Stat label="Pérdida media" value={q.avgLossR === null ? "—" : `${num(q.avgLossR, 2)} R`} />
                    <Stat label="Ganancia / pérdida" value={num(q.payoff, 2)} hint="cuánto gana una buena por cada R que pierde una mala" />
                    <Stat label="Mediana" value={q.medianR === null ? "—" : `${num(q.medianR, 2)} R`} />
                    <Stat label="Mejor / peor" value={`${num(q.bestR, 1)} / ${num(q.worstR, 1)} R`} />
                    <Stat label="Duración mediana" value={q.medianDays === null ? "—" : `${q.medianDays} días`} hint="de la compra a la salida" />
                  </div>
                  <div className="grid gap-6 md:grid-cols-2">
                    <Table head={["Resultado", "Señales"]}>
                      {q.histogram.map((h) => (
                        <tr key={h.label}>
                          <Td>{h.label}</Td>
                          <Td>
                            <span className="inline-flex items-center gap-2">
                              <span className="bg-foreground/70 inline-block h-2 rounded-sm" style={{ width: `${(h.n / Math.max(q.closed, 1)) * 120}px` }} />
                              {h.n}
                            </span>
                          </Td>
                        </tr>
                      ))}
                    </Table>
                    <Table head={["Salida", "Señales", "Media"]}>
                      {q.exits.map((x) => (
                        <tr key={x.rule}>
                          <Td>{EXIT_LABEL[x.rule] ?? x.rule}</Td>
                          <Td>{x.n}</Td>
                          <Td>{num(x.avgR, 2)} R</Td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </>
              )}
              <div className="flex flex-col gap-2">
                <div className="text-sm font-medium">¿Las señales con más puntuación lo hacen mejor?</div>
                {q.calibration ? (
                  <Table head={["Grupo", "Señales", "Puntuación", "Resultado medio", `vs SPY a ${CALIBRATION_HORIZON} sesiones`]}>
                    {q.calibration.map((b) => (
                      <tr key={b.band}>
                        <Td>{b.band}</Td>
                        <Td>{b.n}</Td>
                        <Td>
                          {num(b.minScore, 0)}–{num(b.maxScore, 0)}
                        </Td>
                        <Td>{b.meanR === null ? "—" : `${num(b.meanR, 2)} R`}</Td>
                        <Td>{pct(b.meanExcess)}</Td>
                      </tr>
                    ))}
                  </Table>
                ) : (
                  <p className="text-muted-foreground text-sm">Hacen falta al menos {MIN_CALIBRATION} señales operables con resultado (cerradas o con {CALIBRATION_HORIZON} sesiones de recorrido) para partirlas en tres grupos por puntuación.</p>
                )}
                <p className="text-muted-foreground text-xs">Si el grupo de puntuación alta no lo hace mejor que el de baja, la puntuación no está ordenando bien. Con pocas señales es ruido: la revisión formal es la de STRATEGY §11.</p>
              </div>
            </Section>

            <Section title={`Sombras y coste de cada filtro · ${v}`}>
              <SummaryStats s={ss} />
              <Table head={["Filtro", "Señales", "Cerradas", "Esperanza", `Con ${COST_HORIZON} sesiones`, "vs SPY", "Diferencia con operables", "t", "Lectura"]}>
                {filterCosts(sigs.filter((s) => s.strategy_version === v), evs, outs).map((r) => (
                  <tr key={r.key}>
                    <Td>{r.key === "operable" ? "Operables (referencia)" : `${r.key} · ${blockText(r.key)}`}</Td>
                    <Td>{r.signals}</Td>
                    <Td>{r.closed}</Td>
                    <Td>{r.expectancyR === null ? "—" : `${num(r.expectancyR, 2)} R`}</Td>
                    <Td>{r.n}</Td>
                    <Td>{pct(r.excess)}</Td>
                    <Td>{pct(r.diff)}</Td>
                    <Td>{num(r.t, 1)}</Td>
                    <Td>{r.verdict ? VERDICT[r.verdict] : "—"}</Td>
                  </tr>
                ))}
              </Table>
              <p className="text-muted-foreground text-xs">
                Cada sombra es una señal que el radar habría dado sin ese filtro. «vs SPY» es la rentabilidad media a {COST_HORIZON} sesiones menos la de SPY; la lectura exige al menos {MIN_SAMPLE} señales por lado y |t| ≥ 2. Una señal bloqueada por varias reglas cuenta en cada una. Sirve para medir los filtros con datos propios; cualquier cambio va por ADR.
              </p>
            </Section>
          </div>
        );
      })}

      <Section title={`IC en vivo (Spearman frente al retorno a ${IC_HORIZON_WEEKS} semanas)`}>
        {icRows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Aún no hay semanas con {IC_HORIZON_WEEKS} semanas de recorrido: el primer IC aparecerá {IC_HORIZON_WEEKS} semanas después de la primera ejecución semanal.
          </p>
        ) : (
          <Table head={["Factor", "Última semana", `Media ${IC_WINDOW_WEEKS} sem.`, "Semanas con IC", "Seguidas con IC ≤ 0"]}>
            {FACTORS.map((f) => {
              const s = summarizeIc(icRows.map((r) => r.ic[f]));
              return (
                <tr key={f}>
                  <Td>{FACTOR_LABEL[f]}</Td>
                  <Td>{num(icRows.at(-1)?.ic[f] ?? null, 3)}</Td>
                  <Td>{num(s.mean, 3)}</Td>
                  <Td>{s.weeks}</Td>
                  <Td>{s.nonPositiveStreak}</Td>
                </tr>
              );
            })}
          </Table>
        )}
        <p className="text-muted-foreground text-xs">
          Informativo: la revisión de STRATEGY §11 por IC medio de ConvictionScore ≤ 0 durante {IC_WINDOW_WEEKS} semanas se evalúa a mano mientras no se fije su definición exacta.
        </p>
      </Section>

      <Section title="Atribución por factores (EE. UU.: Fama-French 5 + momentum)">
        {!modelExp && !realExp ? (
          <EmptyState title="Todavía no hay semanas suficientes">
            Hacen falta {MIN_ATTRIBUTION_WEEKS} semanas con posiciones activadas (cartera modelo) o con ejecuciones reales. Entonces verás cuánto rinde el radar por encima de lo que explican el mercado, el tamaño, el valor, la rentabilidad, la inversión y el momentum.
          </EmptyState>
        ) : (
          <>
            <Table head={["Cartera", "Semanas", "Alfa anual", ...FF.map((k) => FF_LABEL[k]), "R²"]}>
              <ExposureRow label="Modelo (cesta equiponderada)" e={modelExp} />
              <ExposureRow label="Real" e={realExp} />
            </Table>
            {(
              [
                ["La cartera modelo", modelExp],
                ["La cartera real", realExp],
              ] as const
            ).map(([l, e]) =>
              e ? (
                <p key={l} className="text-sm">
                  {l}: {Math.abs(e.alphaT) >= 2 ? `alfa ${e.alphaWeekly > 0 ? "positivo" : "negativo"} y significativo` : "alfa no distinguible de cero"}
                  {tilts(e).length ? `; se inclina hacia ${tilts(e).join(" y ")}` : ""}.
                </p>
              ) : null,
            )}
          </>
        )}
        <p className="text-muted-foreground text-xs">
          Regresión semanal del exceso sobre el tipo sin riesgo. Si el alfa no es significativo, lo que aporta el radar se podría conseguir con fondos de factores (calidad y momentum). Contexto, nunca regla.
        </p>
      </Section>

      <Section title="Validación del backtest">
        <KeyValue
          label="Pruebas registradas"
          value={String(trials.length)}
          hint={
            trials.length
              ? `${trials.filter((t) => t.period === "development").length} en desarrollo · ${trials.filter((t) => t.period === "validation").length} en validación · ${trials.filter((t) => t.status === "failed").length} fallidas`
              : "el backtest es la Fase 4"
          }
        />
        <p className="text-muted-foreground text-xs">
          Cada ejecución del backtest queda registrada y no se puede borrar. Con todas ellas se calcula el Sharpe deflactado (el criterio A5 exige ≥ 0,90: descuenta la suerte de haber probado muchas configuraciones) y la probabilidad de sobreajuste (PBO, validación cruzada combinatoria). Informe: <code>radar trials report</code>.
        </p>
      </Section>

      <Section title="Cartera real">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Stat label="Posiciones abiertas" value={pos.filter((p) => p.status === "open").length} />
          <Stat label="Posiciones cerradas" value={closedReal} />
          <Stat label="Resultado realizado" value={eur(realized)} hint="coste medio, EURUSD de cada ejecución" />
        </div>
      </Section>
      <Section title="Cartera real frente a SPY">
        {real.length < 2 || !realEnd ? (
          <EmptyState title="Aún no hay ejecuciones reales">Aparece cuando registres compras y ventas del radar en Cartera: cada viernes se valoran tus posiciones y se comparan con el mismo dinero en SPY.</EmptyState>
        ) : (
          <>
            <LineChart
              height={220}
              lines={[
                { title: "Cartera real", color: "ink", points: real.map((p) => ({ date: p.date, value: p.value - p.invested })) },
                { title: "Mismo dinero en SPY", color: "muted", points: realSpy.map((p, i) => ({ date: p.date, value: p.value - (real[i]?.invested ?? 0) })) },
              ]}
              levels={[0]}
            />
            <div>
              <KeyValue label="Resultado de la cartera real (USD)" value={usd(realEnd.value - realEnd.invested)} />
              {spyEnd && <KeyValue label="Mismo dinero en SPY (USD)" value={usd(spyEnd.value - realEnd.invested)} hint={`diferencia ${usd(realEnd.value - spyEnd.value)}`} />}
            </div>
            <p className="text-muted-foreground text-xs">Ganancia acumulada (valor de mercado − dinero neto invertido), en USD y cierres de los viernes. Mismas compras y ventas, en las mismas fechas, invertidas en SPY.</p>
          </>
        )}
      </Section>
    </>
  );
}
