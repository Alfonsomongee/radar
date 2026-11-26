import { notFound } from "next/navigation";
import { AnalystCard } from "@/components/analyst-card";
import { AnalyzeButton } from "@/components/analyze-button";
import { BlockRadar } from "@/components/block-radar";
import { FundamentalsTable } from "@/components/fundamentals-table";
import { IntegralCard } from "@/components/integral-card";
import { ChartEmbed } from "@/components/charts/chart-embed";
import type { ChartLevel } from "@/lib/charts/levels";
import { Tabs } from "@/components/tabs";
import { TradeCalculator } from "@/components/trade-calculator";
import { TradingViewWidget } from "@/components/tradingview-widget";
import { Delta, Figure, KeyValue } from "@/components/ui/data";
import { ReviewCard } from "@/components/review-card";
import { newsText, wikiText } from "@/lib/attention";
import { Pass, Section, Table, Td } from "@/components/ui-bits";
import { latest } from "@/lib/analyst";
import { filingTitle, filingWeight, G_LABEL, quarterLines, sectorRanks, yoy } from "@/lib/company";
import * as data from "@/lib/data";
import { companyNews, insiderTransactions } from "@/lib/finnhub";
import { addDays, date, dateShort, moneyCompact, num, pct, pctSigned, usd } from "@/lib/format";
import { lines } from "@/lib/fundamentals";
import { classifiedPurchases, clusters } from "@/lib/insiders";
import { FLAG_LABEL, stageSentence, sueText } from "@/lib/funnel";
import { maxDailyReturn, monthlyFactors, monthlyReturns, nearHigh52, residualMomentum } from "@/lib/context-signals";
import { blockText } from "@/lib/signal-view";
import { signalState } from "@/lib/signals";
import { EVENT_LABEL, EXIT_LABEL } from "@/lib/strategy";
import { analyzeNow } from "./actions";

// The on-demand analysis (Server Action) waits for the model: allow up to five minutes.
export const maxDuration = 300;

export async function generateMetadata({ params }: PageProps<"/ticker/[symbol]">) {
  return { title: decodeURIComponent((await params).symbol).toUpperCase() };
}

const LABEL = (r: number | null) =>
  r === null ? "—" : r >= 90 ? "Prioritaria" : r >= 80 ? "Candidata" : r >= 60 ? "En vigilancia" : r >= 40 ? "Neutral" : "Evitar";

type Rule = { passed: boolean | null; detail?: string | null; value?: number | null };

function RuleList({ rules, labels, empty }: { rules: [string, Rule][]; labels?: Record<string, string>; empty: string }) {
  return (
    <ul className="flex flex-col">
      {rules.map(([k, v]) => (
        <li key={k} className="flex gap-3 border-b py-2.5 text-sm last:border-b-0">
          <span className="w-5 shrink-0">
            <Pass ok={v.passed} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-medium">{k}</span> {labels?.[k] && <span className="text-muted-foreground">{labels[k]}</span>}
            {typeof v.value === "number" && <span className="text-muted-foreground"> {num(v.value, 2)}</span>}
            {v.detail && v.detail !== "ok" && <span className="text-muted-foreground block text-xs break-words">{v.detail}</span>}
          </span>
        </li>
      ))}
      {rules.length === 0 && <li className="text-muted-foreground py-2.5 text-sm">{empty}</li>}
    </ul>
  );
}

const FORENSIC_LABEL: Record<string, string> = {
  material_weakness: "Control interno no efectivo",
  going_concern: "Duda sobre la continuidad del negocio",
  non_reliance: "No fiarse de estados financieros anteriores",
};

export default async function TickerPage({ params, searchParams }: PageProps<"/ticker/[symbol]">) {
  const symbol = decodeURIComponent((await params).symbol).toUpperCase();
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : undefined;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  if (!/^[A-Z.\-]{1,10}$/.test(symbol)) notFound();
  const today = new Date().toISOString().slice(0, 10);
  const [tk, bars, hist, sigs, earnings, fund, news, insider, llm, integral, snap, fil, qrows, member] = await Promise.all([
    data.ticker(symbol),
    data.bars(symbol, addDays(today, -365 * 3 - 10)),
    data.scoreHistory(symbol),
    data.signals({ symbol }),
    data.upcomingEarnings([symbol], addDays(today, -1)),
    data.fundamentalsAnnual(symbol),
    companyNews(symbol, addDays(today, -14), today),
    insiderTransactions(symbol, addDays(today, -365 * 4 - 10), today), // 3 prior years to classify (Cohen et al.)
    data.llmReports(symbol),
    data.integralAnalyses(symbol),
    data.metricsSnapshot(symbol),
    data.filings(symbol, 16),
    data.quarterlyFundamentals(symbol),
    data.membership(symbol),
  ]);
  const yearAgo = addDays(today, -365);
  const buys = classifiedPurchases(insider).filter((b) => b.transactionDate >= yearAgo);
  const clustered = clusters(insider.filter((t) => t.transactionDate >= yearAgo));
  if (!tk && bars.length === 0) notFound();
  const peers = snap && tk?.gics_sector ? await data.sectorSnapshots(tk.gics_sector, snap.as_of) : [];
  const ranks = snap ? sectorRanks(snap.metrics, peers.filter((p) => p.symbol !== symbol).map((p) => p.metrics)) : [];
  const quarters = quarterLines(qrows);
  const lastBar = bars[bars.length - 1];
  const prevBar = bars[bars.length - 2];
  const yearBar = lastBar ? [...bars].reverse().find((b) => b.date <= addDays(lastBar.date, -365)) : undefined;
  const dayChg = lastBar && prevBar ? lastBar.close / prevBar.close - 1 : null;
  const yearChg = lastBar && yearBar ? lastBar.close / yearBar.close - 1 : null;
  const since = member.find((m) => m.end_date === null)?.start_date ?? null;

  const [evs, fx, ffDays, shorts, forensic, reviews, att] = await Promise.all([
    data.events(sigs.map((s) => s.id)),
    data.latestEurusd(),
    data.factorDays("us", addDays(today, -365 * 3 - 40)),
    data.shortInterest(symbol),
    data.forensicFlags([symbol]),
    data.signalReviews(symbol, 3),
    data.attention(symbol, 12),
  ]);
  const firstSig = sigs[0];
  const review = firstSig ? (reviews.find((r) => r.signal_id === firstSig.id) ?? null) : null;
  const att0 = att[0] ?? null;
  const hi52 = nearHigh52(bars);
  const maxDay = maxDailyReturn(bars);
  const resMom = residualMomentum(monthlyReturns(bars), monthlyFactors(ffDays));
  const cur = hist[0] ?? null;
  const ctx = cur?.context ?? null;
  const si = shorts[0];
  const siPrev = si ? shorts.find((x) => x.settlement_date <= addDays(si.settlement_date, -80)) : undefined; // ~3 months before
  const wl = cur ? (await data.watchlist(cur.as_of)).find((w) => w.symbol === symbol) : undefined;
  const last = sigs[0];
  const lastState = last ? signalState(last.stop0, evs.filter((e) => e.signal_id === last.id)) : null;

  const levels: ChartLevel[] = [];
  if (last && lastState && (lastState.status === "pendiente" || lastState.status === "abierta")) {
    if (lastState.status === "pendiente") {
      levels.push({ price: last.trigger_price, title: "Activación", color: "ink" });
      levels.push({ price: last.limit_price, title: "Límite", color: "muted" });
    }
    levels.push({ price: last.stop0, title: "Stop inicial", color: "loss" });
    if (lastState.stop > last.stop0) levels.push({ price: lastState.stop, title: "Stop Chandelier", color: "loss" });
  }

  const rules: Record<string, Rule> = { ...(cur?.eligibility ?? {}), ...(last && last.as_of === cur?.as_of ? (last.conditions ?? {}) : {}) };
  const raw = Object.entries(cur?.raw ?? {}).filter(([, v]) => typeof v === "number" || v === null);
  const isG = (k: string) => /^G\d$/.test(k);
  const byId = ([a]: [string, Rule], [b]: [string, Rule]) => a.localeCompare(b, "es", { numeric: true });
  const gSnap = Object.entries(snap?.quality_detail.rules ?? {}).filter(([k]) => isG(k)) as [string, Rule][];
  const eligibility = (gSnap.length ? gSnap : Object.entries(rules).filter(([k]) => isG(k))).sort(byId);
  const entry = Object.entries(rules).filter(([k]) => !isG(k)).sort(byId);
  const fmtMetric = (kind: string, v: number | null) => (v === null ? "—" : kind === "pct" ? pct(v) : `${num(v, 2)}×`);
  const status = snap?.quality_status === "eligible" ? "elegible" : snap?.quality_status === "excluded" ? "excluida" : snap ? "sin datos" : null;

  const live = last && lastState && (lastState.status === "pendiente" || lastState.status === "abierta") ? last : null;
  const plan = live && lastState && (
    <Section title="Cómo se operaría (estrategia A-1.0)" aside={<span>señal del {dateShort(live.as_of)}</span>}>
      {live.blocked_by && (
        <p className="rounded-lg border border-warn p-3 text-sm">
          <b>Esta señal no se opera</b>: está bloqueada por {live.blocked_by} ({blockText(live.blocked_by)}). Se registra como sombra para medir lo que cuesta el filtro. Lo de abajo explica cómo sería si fuese operable, y la calculadora sirve para ver qué te jugarías.
        </p>
      )}
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
        {lastState.status === "pendiente" ? (
          <li>
            <b>Compra</b> con una orden <b>stop-limit</b> el lunes antes de la apertura: se activa si el precio toca <b>{usd(live.trigger_price)}</b> (activación) y no paga más de <b>{usd(live.limit_price)}</b> (límite). Válida hasta el {dateShort(live.valid_until)}; si no se activa, caduca. Si antes de activarse algún cierre queda por debajo del stop, se cancela.
          </li>
        ) : (
          <li>
            <b>Comprada</b> el {dateShort(lastState.fillDate)} a {usd(lastState.fillPrice)}.
          </li>
        )}
        <li>
          <b>Stop loss</b>: en cuanto se ejecute, una orden stop de venta GTC en el bróker a <b>{usd(live.stop0)}</b>. Riesgo por acción (1R): {usd(live.r_usd)}
          {lastState.stop > live.stop0 ? `; el stop vigente ya está en ${usd(lastState.stop)}` : ""}.
        </li>
        <li>
          <b>Tamaño</b>: el que da la calculadora de Cartera según tu capital y el régimen
          {live.theo_shares ? ` (teórico del radar: ${live.theo_shares} acciones)` : ""}. La pérdida máxima si salta el stop es 1R por acción más comisiones.
        </li>
        <li>
          <b>Venta</b>: <b>no hay precio objetivo</b>. Se sale cuando lo marca una regla: el stop Chandelier sube cada día (máximo desde la compra − 3 ATR) y nunca baja; con un cierre a +1,5R el stop pasa al precio de compra; antes de resultados, si vas por debajo de +1R se vende la mitad; y la revisión semanal saca la posición si pierde tendencia, convicción o calidad.
        </li>
        <li>
          <b>Promediar (DCA)</b>: la estrategia no lo permite. No se amplía una posición ni se baja el stop; solo se puede no ejecutar o salir antes (O4). Si quieres invertir poco a poco en el tiempo, eso es para el núcleo de fondos de Patrimonio, no para el radar.
        </li>
      </ol>
      <TradeCalculator
        shares={live.theo_shares ?? 10}
        buy={lastState.status === "abierta" && lastState.fillPrice ? lastState.fillPrice : live.trigger_price}
        r={live.r_usd}
        eurusd={fx?.eurusd ?? null}
      />
    </Section>
  );

  const overview = (
    <div className="flex flex-col gap-12">
      <ChartEmbed symbol={symbol} name={tk?.name ?? undefined} params={sp} levels={levels} />
      {plan}

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Puntuación del radar">
          <div>
            <KeyValue label="Clasificación" value={LABEL(cur?.conv_rank ?? null)} hint={cur ? `semana del ${dateShort(cur.as_of, false)}` : undefined} />
            <KeyValue label="ConvRank (percentil de convicción)" value={num(cur?.conv_rank ?? null, 1)} />
            <KeyValue label="FundRank (fundamentales)" value={num(cur?.fund_rank ?? null, 1)} />
            <KeyValue label="MomRank (momentum 12-1)" value={num(cur?.mom_rank ?? null, 1)} />
            <KeyValue label="ConvictionScore" value={num(cur?.conviction ?? null, 3)} />
            <KeyValue label="Elegible" value={cur ? (cur.eligible ? "Sí" : "No") : "—"} />
          </div>
        </Section>
        <Section title="Bloques (z y percentil)">
          <BlockRadar z={cur?.z ?? null} />
        </Section>
      </div>

      {review && <ReviewCard row={review} />}

      <Section title="Contexto de la literatura (informativo)">
        <div>
          <KeyValue
            label="Momentum residual"
            value={resMom ? `${resMom.score >= 0 ? "+" : "−"}${num(Math.abs(resMom.score), 1)}` : "—"}
            hint={resMom ? `subida propia de la empresa en los 11 meses anteriores a ${resMom.to}, descontado mercado, tamaño y valor (${pctSigned(resMom.alphaFree12)}); > +1 es fuerte` : "hacen falta 24 meses de precios y factores"}
          />
          <KeyValue
            label="Cerca del máximo de 52 semanas"
            value={hi52 ? pct(hi52.ratio) : "—"}
            hint={hi52 ? `máximo ${usd(hi52.high)} el ${dateShort(hi52.date)}; cuanto más cerca de 100 %, mejor en la literatura` : undefined}
          />
          <KeyValue
            label="Mayor subida diaria del último mes"
            value={maxDay ? pctSigned(maxDay.ret) : "—"}
            hint={
              maxDay
                ? `el ${dateShort(maxDay.date)}${typeof ctx?.max21_pct === "number" ? `; percentil ${num(ctx.max21_pct, 0)} del universo` : ""}; las subidas diarias extremas (tipo «lotería») suelen ir seguidas de peores rentabilidades, salvo si fueron por resultados`
                : undefined
            }
          />
          <KeyValue
            label="Sorpresa de resultados (SUE)"
            value={sueText(ctx?.sue)}
            hint="beneficio por acción del último trimestre frente al mismo trimestre del año anterior, en desviaciones típicas de los 8 últimos; tras sorpresas grandes el precio suele seguir en la misma dirección (deriva post-resultados)"
          />
          <KeyValue
            label="Posiciones cortas (FINRA)"
            value={si ? `${num(si.days_to_cover, 1)} días para cubrir` : "—"}
            hint={
              si
                ? `${typeof ctx?.si_pct === "number" ? `${pct(ctx.si_pct)} de las acciones; ` : ""}${num(si.short_qty, 0)} acciones a ${dateShort(si.settlement_date)}${siPrev ? ` (${pctSigned(si.short_qty / siPrev.short_qty - 1)} en 3 meses)` : ""}${typeof ctx?.dtc_pct === "number" ? `; percentil ${num(ctx.dtc_pct, 0)} del universo` : ""}; muchos cortos anticipan peores rentabilidades y más riesgo de subidas bruscas`
                : "sin datos de FINRA todavía"
            }
          />
          <KeyValue
            label="Atención en Wikipedia (7 días)"
            value={wikiText(att0)}
            hint={att0 ? `semana del ${dateShort(att0.as_of)}; mucha atención anómala suele preceder a peores rentabilidades (Da, Engelberg y Gao). Solo se registra, para medirlo más adelante` : "se registra cada semana desde el 2026-11-16"}
          />
          <KeyValue label="Noticias (7 días)" value={newsText(att0)} hint={att0 ? "titulares distintos en Finnhub; las empresas con poca cobertura tienden a rendir algo más (Fang y Peress)" : undefined} />
        </div>
        {(ctx?.flags?.length ?? 0) > 0 && (
          <ul className="text-warn flex flex-col gap-1 text-sm">
            {ctx?.flags.map((f) => (
              <li key={f}>{FLAG_LABEL[f] ?? f}</li>
            ))}
          </ul>
        )}
        {forensic.length > 0 && (
          <div className="flex flex-col gap-1 text-sm">
            <p className="text-warn">Alarmas forenses en EDGAR (últimos 2 años): revísalas en el documento, pueden ser falsos positivos.</p>
            <ul className="flex flex-col">
              {forensic.slice(0, 6).map((x) => (
                <li key={`${x.kind}-${x.accession_no}-${x.document}`} className="flex justify-between gap-3 border-b py-1.5 last:border-b-0">
                  <a
                    className="min-w-0 truncate underline-offset-4 hover:underline"
                    href={`https://www.sec.gov/Archives/edgar/data/${Number(x.cik)}/${x.accession_no.replaceAll("-", "")}/${x.document}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {FORENSIC_LABEL[x.kind] ?? x.kind}
                  </a>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {x.form} · {x.file_date ? dateShort(x.file_date) : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-muted-foreground text-xs">
          Medidas con respaldo académico que la estrategia no usa (ver <code>docs/LITERATURA_SELECCION.md</code>). No afectan a ninguna señal (ADR-0009 y ADR-0015). Precio sin dividendos. Cortos: FINRA, quincenal; alarmas: búsqueda de texto de EDGAR con frases fijas; atención: Wikipedia y Finnhub (ADR-0016).
        </p>
      </Section>

      <Section title="Por qué el radar lo mira o no">
        <div className="grid gap-10 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="text-muted-foreground text-sm">Calidad (G1–G7){status ? `: ${status}` : ""}</h3>
            <RuleList rules={eligibility} labels={G_LABEL} empty="Sin evaluación publicada." />
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-muted-foreground text-sm">Entrada y setup esta semana</h3>
            {cur?.funnel !== undefined && <p className="text-sm">{stageSentence(cur?.funnel)}</p>}
            <RuleList rules={entry} empty="Sin reglas de entrada evaluadas esta semana." />
            {wl && (
              <p className="text-sm">
                En vigilancia: falta {wl.missing_rules?.join(", ")}.{" "}
                <span className="text-muted-foreground">
                  {Object.values(wl.distance ?? {})
                    .map((d) => d.text)
                    .join(" · ")}
                </span>
              </p>
            )}
          </div>
        </div>
      </Section>

      {ranks.length > 0 && (
        <Section title={`Comparado con su sector${tk?.gics_sector ? ` (${tk.gics_sector})` : ""}`} aside={<span>{ranks[0]?.n ?? 0} empresas</span>}>
          <ul className="flex flex-col">
            {ranks.map((r) => (
              <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b py-3 text-sm last:border-b-0 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7rem]">
                <span>{r.label}</span>
                <span className="text-right tabular-nums md:order-3">
                  {fmtMetric(r.kind, r.value)}
                  <span className="text-muted-foreground block text-xs">mediana {fmtMetric(r.kind, r.median)}</span>
                </span>
                <span className="col-span-2 flex items-center gap-3 md:col-span-1">
                  <span className="bg-muted relative h-1.5 flex-1 rounded-full">
                    <span aria-hidden className="bg-border absolute top-1/2 left-1/2 h-3 w-px -translate-y-1/2" />
                    {r.percentile !== null && <span className="bg-foreground absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${r.percentile * 100}%` }} />}
                  </span>
                  <span className="text-muted-foreground w-28 text-xs tabular-nums">{r.percentile === null ? "sin datos" : `mejor que el ${num(r.percentile * 100, 0)} %`}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            Posición entre las empresas del mismo sector GICS del S&amp;P 500 (TTM point-in-time{snap ? `, ${dateShort(snap.as_of)}` : ""}). En deuda y dilución, menos es mejor. Informativo: la puntuación del radar ya tiene en cuenta el sector a su manera (N1–N8).
          </p>
        </Section>
      )}

      {quarters.length > 0 && (
        <Section title="Resultados trimestrales">
          <Table head={["Trimestre", "Ingresos", "vs. año anterior", "EBIT", "Margen op.", "Beneficio neto", "Caja libre"]}>
            {quarters.map((q, i) => {
              const g = yoy(quarters, "revenue", i);
              return (
                <tr key={q.period_end}>
                  <Td>{dateShort(q.period_end)}</Td>
                  <Td>{moneyCompact(q.revenue)}</Td>
                  <Td>
                    <Delta value={g}>{pctSigned(g)}</Delta>
                  </Td>
                  <Td>{moneyCompact(q.operating_income)}</Td>
                  <Td>{pct(q.om)}</Td>
                  <Td>{moneyCompact(q.net_income)}</Td>
                  <Td>{moneyCompact(q.fcf)}</Td>
                </tr>
              );
            })}
          </Table>
          <p className="text-muted-foreground text-xs">EDGAR, última versión publicada de cada trimestre (el cuarto se deriva del anual). Caja libre = flujo operativo − capex.</p>
        </Section>
      )}

      <Section title="Fundamentales (10 años, point-in-time)">
        <FundamentalsTable data={lines(fund)} />
      </Section>

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Presentaciones a la SEC" aside={since ? <span>En el S&amp;P 500 desde {dateShort(since)}</span> : undefined}>
          <ul className="flex flex-col">
            {fil.map((f) => (
              <li key={f.accession_no} className="border-b last:border-b-0">
                <a href={f.url} target="_blank" rel="noopener noreferrer" className="hover:bg-accent/60 -mx-2 flex items-baseline justify-between gap-3 rounded-md px-2 py-2.5 text-sm">
                  <span className={filingWeight(f) === "serious" ? "text-warn" : undefined}>{filingTitle(f)}</span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{dateShort(f.filed_at ?? f.accepted_at.slice(0, 10))}</span>
                </a>
              </li>
            ))}
            {fil.length === 0 && <li className="text-muted-foreground py-2.5 text-sm">Sin presentaciones guardadas.</li>}
          </ul>
        </Section>
        <div className="flex flex-col gap-10">
          <Section title="Próximos eventos">
            <ul className="flex flex-col text-sm">
              {earnings.map((e) => (
                <li key={e.date} className="border-b py-2.5 last:border-b-0">
                  Resultados el {dateShort(e.date)} <span className="text-muted-foreground">({e.time === "bmo" ? "antes de la apertura" : e.time === "amc" ? "tras el cierre" : "hora desconocida"})</span>
                </li>
              ))}
              {earnings.length === 0 && <li className="text-muted-foreground py-2.5">Sin fechas conocidas.</li>}
            </ul>
          </Section>
          <Section title="Compras de directivos (12 meses)">
            {clustered.length > 0 && <p className="text-sm">Compras agrupadas: {clustered.map((c) => `${dateShort(c.from, false)}–${dateShort(c.to, false)} (${c.insiders.length} directivos)`).join(" · ")}</p>}
            <ul className="flex flex-col text-sm">
              {buys.slice(0, 8).map((b, i) => (
                <li key={i} className="flex justify-between gap-3 border-b py-2.5 last:border-b-0">
                  <span className="min-w-0 truncate">
                    {b.name} <span className={b.kind === "oportunista" ? "text-gain text-xs" : "text-muted-foreground text-xs"}>{b.kind}</span>
                  </span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {num(b.change, 0)} acc. · {usd(b.transactionPrice)} · {dateShort(b.transactionDate, false)}
                  </span>
                </li>
              ))}
              {buys.length === 0 && <li className="text-muted-foreground py-2.5">Sin compras en mercado abierto (Form 4, código P).</li>}
            </ul>
            <p className="text-muted-foreground text-xs">
              Informativo: no forma parte de las reglas. «Rutinario»: operó en el mismo mes en cada uno de los tres años anteriores; «oportunista»: operó esos tres años sin repetir mes. Solo las compras oportunistas anticipan rentabilidades (Cohen, Malloy y Pomorski, 2012). Fuente: Finnhub.
            </p>
          </Section>
        </div>
      </div>

      <Section title="Noticias (14 días)">
        <ul className="flex flex-col">
          {news.map((n) => (
            <li key={n.url} className="border-b last:border-b-0">
              <a href={n.url} target="_blank" rel="noopener noreferrer" className="hover:bg-accent/60 -mx-2 flex flex-col gap-0.5 rounded-md px-2 py-2.5">
                <span className="text-[15px]">{n.headline}</span>
                <span className="text-muted-foreground text-xs">
                  {dateShort(new Date(n.datetime * 1000).toISOString().slice(0, 10))} · {n.source}
                </span>
              </a>
            </li>
          ))}
          {news.length === 0 && <li className="text-muted-foreground py-2.5 text-sm">Sin noticias (o sin FINNHUB_API_KEY).</li>}
        </ul>
      </Section>

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Historial de puntuación">
          <Table head={["Semana", "Elegible", "ConvRank", "FundRank", "MomRank"]}>
            {hist.slice(0, 26).map((h) => (
              <tr key={h.as_of}>
                <Td>{dateShort(h.as_of)}</Td>
                <Td>
                  <Pass ok={h.eligible} />
                </Td>
                <Td>{num(h.conv_rank, 1)}</Td>
                <Td>{num(h.fund_rank, 1)}</Td>
                <Td>{num(h.mom_rank, 1)}</Td>
              </tr>
            ))}
          </Table>
        </Section>
        <Section title="Señales">
          <Table head={["Semana", "Tipo", "Activación", "Stop", "Estado"]} empty="Sin señales registradas.">
            {sigs.map((s) => {
              const e = evs.filter((x) => x.signal_id === s.id);
              const st = signalState(s.stop0, e);
              return (
                <tr key={s.id} title={e.map((x) => `${date(x.ts)} ${EVENT_LABEL[x.type] ?? x.type}${x.price ? ` ${num(x.price)}` : ""}`).join(" · ")}>
                  <Td>{dateShort(s.as_of)}</Td>
                  <Td>{s.blocked_by ? `sombra (${s.blocked_by})` : "operable"}</Td>
                  <Td>{usd(s.trigger_price)}</Td>
                  <Td>{usd(s.stop0)}</Td>
                  <Td>
                    {st.status}
                    {st.exitRule ? `: ${EXIT_LABEL[st.exitRule] ?? st.exitRule}` : ""}
                  </Td>
                </tr>
              );
            })}
          </Table>
        </Section>
      </div>

      <details>
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm">Todas las métricas TTM ({raw.length})</summary>
        <div className="mt-3 grid grid-cols-1 gap-x-10 sm:grid-cols-2 md:grid-cols-3">
          {raw.map(([k, v]) => (
            <KeyValue key={k} label={k} value={num(v as number | null, 3)} />
          ))}
        </div>
      </details>
    </div>
  );

  return (
    <>
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-light tracking-tight">
            {tk?.name ?? symbol} <span className="text-muted-foreground">{symbol}</span>
          </h1>
          <p className="text-muted-foreground text-sm">{[tk?.gics_sector, tk?.gics_industry].filter(Boolean).join(" · ")}</p>
        </div>
        {lastBar && (
          <Figure
            size="md"
            value={usd(lastBar.close)}
            change={
              <span>
                <Delta value={dayChg}>{pctSigned(dayChg, 2)}</Delta> <span className="text-muted-foreground">en la sesión del {dateShort(lastBar.date, false)}</span>
                {yearChg !== null && (
                  <>
                    {" · "}
                    <Delta value={yearChg}>{pctSigned(yearChg)}</Delta> <span className="text-muted-foreground">en 1 año</span>
                  </>
                )}
              </span>
            }
          />
        )}
      </div>
      {msg && <p className="bg-muted rounded-lg px-4 py-3 text-sm">{msg}</p>}
      <Tabs
        initial={tab}
        tabs={[
          { id: "ficha", label: "Ficha", content: overview },
          {
            id: "analisis",
            label: "Análisis con IA",
            content: (
              <div className="flex flex-col gap-4">
                <form action={analyzeNow} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="symbol" value={symbol} />
                  <AnalyzeButton />
                  <span className="text-muted-foreground text-xs">
                    Usa todos los datos ya extraídos de {symbol}: indicadores técnicos, puntuación y reglas del radar (y cuáles de las reglas de entrada cumple hoy), fundamentales de 10 años, eventos, noticias y el último resumen de EDGAR.
                  </span>
                </form>
                <form action={analyzeNow} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="symbol" value={symbol} />
                  <input type="hidden" name="depth" value="deep" />
                  <AnalyzeButton label="Analizar a fondo" busy="Pensando a fondo… puede tardar 2-3 minutos" />
                  <span className="text-muted-foreground text-xs">Modelo de razonamiento de DeepSeek (de pago, dentro del presupuesto mensual): contrasta los datos y razona antes de responder.</span>
                </form>
                <IntegralCard rows={integral} />
              </div>
            ),
          },
          { id: "analista", label: "Informes SEC (IA)", content: <AnalystCard row={latest(llm)} /> },
          { id: "tv", label: "TradingView", content: <TradingViewWidget symbol={symbol} /> },
        ]}
      />
    </>
  );
}
