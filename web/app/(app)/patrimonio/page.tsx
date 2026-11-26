import Link from "next/link";
import { LineChart } from "@/components/line-chart";
import { SubmitButton } from "@/components/submit-button";
import { AllocationBar } from "@/components/ui/allocation-bar";
import { Delta, EmptyState, Figure, KeyValue, Segmented } from "@/components/ui/data";
import { Section, Table, Td } from "@/components/ui-bits";
import { date, dateShort, daysBefore, eur, eurSigned, num, pct, pctSigned } from "@/lib/format";
import { benchmarkCurve, inEur, type PriceAt } from "@/lib/wealth/benchmark";
import * as wealthData from "@/lib/wealth/data";
import { shortName } from "@/lib/wealth/names";
import { inPeriod, parsePeriod, PERIOD_TEXT, PERIODS, periodChange } from "@/lib/wealth/period";
import { assetIrr, returnsOf, since } from "@/lib/wealth/returns";
import { riskReport } from "@/lib/wealth/risk-report";
import { band, contributionToTarget } from "@/lib/wealth/targets";
import { wealthSummary } from "@/lib/wealth/summary";
import { rebuildHistory, refreshMetrics, refreshPrices } from "./actions";

// Server Actions of this page (prices, history) run within this limit; the default can be too short.
export const maxDuration = 120;
export const metadata = { title: "Patrimonio" };

const KIND_LABEL: Record<string, string> = { fondo: "Fondos", accion: "Acciones", etf: "ETF", cripto: "Cripto", efectivo: "Efectivo" };
const BUCKET_LABEL: Record<string, string> = { vida: "Vida", medio: "Medio plazo", largo: "Largo plazo" };
const n = (x: { toNumber: () => number } | null | undefined) => (x ? x.toNumber() : null);

export default async function WealthPage({ searchParams }: PageProps<"/patrimonio">) {
  const sp = await searchParams;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  const period = parsePeriod(sp.p);
  const w = await wealthSummary();
  const { v, total, latent, stale, issues, nvda, targets, checks, coreDev, bucketDev, classDev, classTargets, instruments, age } = w;
  const totalN = total.toNumber();
  const share = (x: { toNumber: () => number }) => (total.isZero() ? null : x.toNumber() / totalN);
  const points = inPeriod(w.curve, period);
  const change = periodChange(points);
  const cost = v.positions.reduce((s, p) => s + (p.costEur?.toNumber() ?? 0), 0);
  const insName = (id: string) => {
    const i = instruments.find((x) => x.id === id);
    return i ? shortName(i) : id;
  };
  const ppCls = (d: { toNumber: () => number } | null) => (d === null ? "" : Math.abs(d.toNumber()) >= 5 ? "text-loss" : Math.abs(d.toNumber()) >= 2 ? "text-warn" : "");
  const pp = (d: { toNumber: () => number } | null) => (d === null ? "—" : `${d.toNumber() > 0 ? "+" : d.toNumber() < 0 ? "−" : ""}${num(Math.abs(d.toNumber()), 1)} pp`);
  const worst = [...coreDev].filter((d) => d.diffPp !== null).sort((a, b) => Math.abs((b.diffPp as { toNumber: () => number }).toNumber()) - Math.abs((a.diffPp as { toNumber: () => number }).toNumber()))[0];
  // Same start and same contributions, invested in an index instead (EUR).
  const spyIns = instruments.find((i) => i.ticker === "SPY" && i.kind === "efectivo");
  const fxIns = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const worldIns = instruments.find((i) => i.kind === "fondo" && /developed world/i.test(i.name));
  const hist = async (id: string | undefined): Promise<PriceAt[]> => (id ? (await wealthData.priceHistory(id)).map((x) => ({ date: x.date, price: Number(x.price) })) : []);
  const [spyUsd, eurusd, world] = await Promise.all([hist(spyIns?.id), hist(fxIns?.id), hist(worldIns?.id)]);
  const spyCurve = benchmarkCurve(points, inEur(spyUsd, eurusd));
  const worldCurve = benchmarkCurve(points, world);
  const youEnd = points[points.length - 1]?.value ?? null;
  const bench = [
    { key: "spy", label: "S&P 500 (SPY, en euros)", curve: spyCurve },
    { key: "world", label: worldIns ? `${shortName(worldIns)} (tu fondo del núcleo)` : "MSCI World", curve: worldCurve },
  ].filter((b) => b.curve.length >= 2);
  const risk = await riskReport(w, { mu: 0.06, years: 1, classTargets }).catch(() => null);
  // Return of the assets (TWR) and of your money (TIR) over three windows.
  const year = w.today.slice(0, 4);
  const rets = [
    { key: "max", label: "Desde el inicio", r: returnsOf(w.curve) },
    { key: "ytd", label: `En ${year}`, r: returnsOf(since(w.curve, `${Number(year) - 1}-12-31`)) },
    { key: "1a", label: "Último año", r: returnsOf(inPeriod(w.curve, "1a")) },
  ].flatMap((x) => (x.r ? [{ ...x, r: x.r }] : []));
  const all = rets.find((x) => x.key === "max")?.r ?? null;
  const pp1 = (x: number) => `${num(Math.abs(x) * 100, 1)} puntos`;
  // Per-asset TIR from its own buys and sells (shown once held for a year).
  const irrOf = (id: string, value: number | null) => {
    const trades = w.txs
      .filter((t) => t.instrument_id === id && (t.type === "compra" || t.type === "venta") && t.value_eur && t.status === "ok")
      .map((t) => ({ date: t.occurred_at.slice(0, 10), eur: Math.abs(Number(t.value_eur)), side: (t.type === "compra" ? "buy" : "sell") as "buy" | "sell" }));
    const first = trades.map((t) => t.date).sort()[0];
    if (!first || value === null || first > daysBefore(w.today, 365)) return null;
    return assetIrr(trades, value, w.today);
  };
  const classVals = new Map([...v.byKind.entries()].map(([k, x]) => [k, x.toNumber()]));
  const toTarget = classTargets.size ? contributionToTarget(classVals, classTargets) : null;
  const riskTop = risk?.rows.slice(0, 2) ?? [];
  const positions = [...v.positions].sort((a, b) => (b.valueEur?.toNumber() ?? 0) - (a.valueEur?.toNumber() ?? 0));

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Patrimonio</h1>
        <div className="flex flex-wrap items-center gap-2">
          <form action={refreshPrices}>
            <SubmitButton pending="Actualizando">Actualizar precios</SubmitButton>
          </form>
          <form action={refreshMetrics}>
            <SubmitButton pending="Trayendo métricas" title="Métricas on-chain de BTC y ETH (Coin Metrics) e índice de miedo y codicia: contexto para la explicación, no cambian el veredicto">
              Actualizar métricas
            </SubmitButton>
          </form>
          <form action={rebuildHistory}>
            <SubmitButton pending="Recalculando" title="Reconstruye la curva histórica desde los movimientos y los precios (idempotente)">
              Recalcular histórico
            </SubmitButton>
          </form>
          <Link href="/patrimonio/nuevo" className="bg-foreground text-background h-9 rounded-full px-4 text-sm leading-9">
            Nuevo movimiento
          </Link>
        </div>
      </div>
      {msg && (
        <p role="status" className={`rounded-lg px-4 py-3 text-sm ${/fall|error|no se pudo|incompleto|excluido/i.test(msg) ? "bg-warn-soft text-warn" : "bg-gain-soft text-gain"}`}>
          {msg}
        </p>
      )}

      <section className="flex flex-col gap-5">
        <Figure
          value={eur(totalN)}
          change={
            <span className="flex flex-col gap-0.5">
              {change && (
                <span>
                  <Delta value={change.gain}>
                    {eurSigned(change.gain)} · {pctSigned(change.pct)}
                  </Delta>{" "}
                  <span className="text-muted-foreground">{PERIOD_TEXT[period]}, sin contar aportaciones</span>
                </span>
              )}
              <span className="text-muted-foreground text-sm">
                Plusvalía latente <Delta value={n(latent)}>{eurSigned(n(latent))}</Delta>
                {cost > 0 && <> ({pctSigned((n(latent) ?? 0) / cost)} sobre el coste)</>} · precios del {w.fetched ? dateShort(w.fetched) : "—"}
              </span>
            </span>
          }
        />
        {points.length >= 2 ? (
          <LineChart
            height={240}
            lines={[
              { title: "Valor", color: "ink", points: points.map((c) => ({ date: c.date, value: c.value })) },
              { title: "Aportado", color: "faint", points: points.map((c) => ({ date: c.date, value: c.invested })) },
            ]}
          />
        ) : (
          <EmptyState title="Aún no hay histórico">Registra movimientos, pulsa «Actualizar precios» y luego «Recalcular histórico».</EmptyState>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Periodo" active={period} items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: `/patrimonio?p=${p.key}` }))} />
          <span className="text-muted-foreground text-[13px]">
            Gris: dinero aportado neto. Puntos semanales{w.curveStale ? " (más de 7 días: «Recalcular histórico»)" : ""}.
          </span>
        </div>
      </section>

      {rets.length > 0 && (
        <Section title="Rentabilidad" aside="Tus activos frente a tu dinero">
          <Table head={["Periodo", "Activos (TWR)", "Tu dinero (TIR)", "Diferencia", "Ganancia"]}>
            {rets.map(({ key, label, r }) => (
              <tr key={key}>
                <Td>
                  {label}
                  <span className="text-muted-foreground block text-xs">desde el {dateShort(r.from)}</span>
                </Td>
                <Td>
                  <Delta value={r.twrAnnual}>{pctSigned(r.twrAnnual)}</Delta>
                  {r.years >= 1 && <span className="text-muted-foreground text-xs"> al año</span>}
                </Td>
                <Td>
                  <Delta value={r.irr}>{pctSigned(r.irr)}</Delta>
                  {r.years >= 1 && <span className="text-muted-foreground text-xs"> al año</span>}
                </Td>
                <Td className={r.gap === null ? "" : r.gap <= -0.005 ? "text-loss" : r.gap >= 0.005 ? "text-gain" : "text-muted-foreground"}>
                  {r.gap === null ? "—" : `${r.gap >= 0 ? "+" : "−"}${num(Math.abs(r.gap) * 100, 1)} pp`}
                </Td>
                <Td>
                  <Delta value={r.gain}>{eurSigned(r.gain)}</Delta>
                </Td>
              </tr>
            ))}
          </Table>
          {all && all.gap !== null && (
            <p className="max-w-prose text-[15px] leading-relaxed">
              {Math.abs(all.gap) < 0.005
                ? "El momento de tus aportaciones apenas ha influido: tu resultado es el de tus activos."
                : all.gap < 0
                  ? `El momento de tus aportaciones te ha costado ${pp1(all.gap)}${all.years >= 1 ? " al año" : ""}: pusiste más dinero antes de las caídas que antes de las subidas.`
                  : `El momento de tus aportaciones te ha sumado ${pp1(all.gap)}${all.years >= 1 ? " al año" : ""}: pusiste más dinero antes de las subidas.`}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            TWR: rentabilidad de los activos, sin importar cuándo aportaste (encadena semanas con el método Dietz modificado). TIR: rentabilidad de tu dinero, que pesa cada euro por el tiempo que ha estado invertido. La diferencia es la «brecha de comportamiento»; según Morningstar, al inversor medio le cuesta entre 1 y 1,6 puntos al año. Con menos de un año, las cifras son del periodo, no anuales.
          </p>
        </Section>
      )}

      {bench.length > 0 && youEnd !== null && (
        <Section title="Frente a invertir lo mismo en un índice" aside={<span>{PERIOD_TEXT[period]}</span>}>
          <LineChart
            height={220}
            lines={[
              { title: "Tu patrimonio", color: "ink", points: points.map((c) => ({ date: c.date, value: c.value })) },
              ...bench.map((b, i) => ({ title: b.key === "spy" ? "SPY €" : "MSCI World", color: i === 0 ? "muted" : "faint", points: b.curve })),
            ]}
          />
          <div>
            <KeyValue label="Tu patrimonio" value={eur(youEnd)} />
            {bench.map((b) => {
              const end = b.curve[b.curve.length - 1]?.value ?? 0;
              const start = b.curve[0]?.date ?? "";
              return <KeyValue key={b.key} label={`${b.label}${start > (points[0]?.date ?? "") ? `, desde el ${dateShort(start, false)}` : ""}`} value={eur(end)} hint={<Delta value={youEnd - end}>{youEnd - end >= 0 ? "vas por delante " : "vas por detrás "}{eurSigned(youEnd - end).replace(/^[+−]/, "")}</Delta>} />;
            })}
          </div>
          <p className="text-muted-foreground text-xs">Mismo valor de partida y mismas aportaciones netas en las mismas fechas, invertidas en el índice. Sin comisiones ni impuestos. Sirve para saber si tus decisiones fuera del núcleo suman o restan.</p>
        </Section>
      )}

      {risk && (
        <Section title="Riesgo" aside={<Link href="/patrimonio/riesgo">Ver el detalle</Link>}>
          <p className="max-w-prose text-[15px] leading-relaxed">
            Volatilidad anual del {pct(risk.volAnnual)}: en un mes malo (uno de cada veinte) podrías perder {eur(Math.abs(risk.mc.month1Loss5 * risk.total))} o más.{" "}
            {riskTop.length > 0 && `${riskTop.map((x) => `${x.name} pone el ${pct(x.riskShare)}`).join(" y ")} del riesgo con el ${pct(riskTop.reduce((s2, x) => s2 + x.weight, 0))} del dinero.`}
          </p>
        </Section>
      )}

      <Section title="Reparto">
        <AllocationBar label="Por tipo de activo" parts={[...v.byKind.entries()].map(([k, x]) => ({ key: k, label: KIND_LABEL[k] ?? k, value: x.toNumber() }))} />
        {worst?.diffPp && Math.abs(worst.diffPp.toNumber()) >= 0.5 && (
          <p className="text-[15px]">
            {worst.diffPp.toNumber() < 0 ? "Te faltan" : "Te sobran"} {num(Math.abs(worst.diffPp.toNumber()), 1)} pp de {insName(worst.id)} respecto a tu objetivo del núcleo.{" "}
            <Link href="/patrimonio/aportar" className="text-muted-foreground underline underline-offset-4">
              Repartir una aportación
            </Link>
          </p>
        )}
      </Section>

      <Section title="Posiciones">
        <Table head={["Activo", "Valor", "Peso", "Coste", "Latente", "TIR", "Cantidad", "Precio (EUR)", "Precio a"]} empty="Sin movimientos todavía. Registra el primero con «Nuevo movimiento».">
          {positions.map((p) => (
            <tr key={p.instrument.id}>
              <Td>
                <Link href={`/patrimonio/${p.instrument.id}`} className="font-medium underline-offset-4 hover:underline">
                  {p.instrument.ticker ?? shortName(p.instrument)}
                </Link>{" "}
                <span className="text-muted-foreground text-xs">{KIND_LABEL[p.instrument.kind]}</span>
              </Td>
              <Td>{eur(n(p.valueEur))}</Td>
              <Td>{p.valueEur ? pct(share(p.valueEur)) : "—"}</Td>
              <Td>{eur(n(p.costEur))}</Td>
              <Td>
                <Delta value={n(p.latentEur)}>{eurSigned(n(p.latentEur))}</Delta>
              </Td>
              <Td>
                {(() => {
                  const r = p.instrument.kind === "efectivo" ? null : irrOf(p.instrument.id, n(p.valueEur));
                  return r === null ? (
                    <span className="text-muted-foreground" title="Se muestra con al menos un año de historia">
                      —
                    </span>
                  ) : (
                    <Delta value={r}>{pctSigned(r)} al año</Delta>
                  );
                })()}
              </Td>
              <Td>{p.quantity.toDecimalPlaces(p.instrument.kind === "cripto" ? 8 : 4).toFixed().replace(".", ",")}</Td>
              <Td>{num(n(p.priceEur), p.instrument.kind === "cripto" ? 4 : 2)}</Td>
              <Td className={p.stale || (age(p.priceDate) ?? 0) > 5 ? "text-warn" : "text-muted-foreground"}>{p.priceDate ? dateShort(p.priceDate, false) : "—"}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <div className="grid gap-10 md:grid-cols-2">
        <Section title="Por cuenta">
          <div>
            {v.byAccount.map(({ account: a, valueEur }) => (
              <KeyValue key={a.id} label={`${a.entity} · ${a.name}${a.status === "to_confirm" ? " (por confirmar)" : ""}`} value={eur(n(valueEur))} hint={pct(share(valueEur))} />
            ))}
          </div>
        </Section>
        <Section title="Por horizonte y divisa">
          <div>
            {[...v.byBucket.entries()].map(([k, x]) => (
              <KeyValue key={k} label={BUCKET_LABEL[k] ?? k} value={eur(n(x))} hint={pct(share(x))} />
            ))}
            {[...v.byCurrency.entries()].map(([k, x]) => (
              <KeyValue key={k} label={`En ${k}`} value={eur(n(x))} hint={pct(share(x))} />
            ))}
            {nvda && <KeyValue label="Exposición real a NVIDIA" value={eur(nvda.totalEur)} hint={`${nvda.pctOfWealth === null ? "" : `${num(nvda.pctOfWealth, 1)} % · `}directa ${eur(nvda.directEur)} + fondos ${eur(nvda.viaFundsEur)}`} />}
          </div>
        </Section>
      </div>

      <Section title="Frente a tu objetivo" aside={<Link href="/patrimonio/objetivo">Definir objetivo</Link>}>
        {targets.length === 0 ? (
          <EmptyState title="Sin asignación objetivo" action={<Link href="/patrimonio/objetivo" className="underline underline-offset-4">Definirla</Link>}>
            Clases de activo (fondos, acciones, cripto, efectivo), núcleo por fondo y horizontes.
          </EmptyState>
        ) : (
          <div className="grid gap-4">
            {checks.filter((c) => !c.ok).map((c) => (
              <p key={c.scope} className="bg-warn-soft text-warn rounded-lg px-4 py-3 text-sm">
                Los pesos objetivo de «{c.scope === "nucleo" ? "núcleo" : c.scope === "bucket" ? "cubos" : c.scope}» suman {c.sum.toDecimalPlaces(4).toFixed()} %, no 100 %: las desviaciones no son fiables hasta corregirlo.
              </p>
            ))}
            {classDev.length > 0 && (
              <>
                <Table head={["Clase de activo", "Peso actual", "Objetivo", "Banda", "Desviación"]}>
                  {classDev.map((d) => {
                    const b = d.targetPct === null ? null : band(d.actualPct.toNumber(), d.targetPct.toNumber());
                    return (
                      <tr key={d.id}>
                        <Td>{KIND_LABEL[d.id] ?? d.id}</Td>
                        <Td>{num(d.actualPct.toNumber(), 1)} %</Td>
                        <Td>{d.targetPct === null ? "sin objetivo" : `${num(d.targetPct.toNumber(), 1)} %`}</Td>
                        <Td>{b ? `${num(b.lowerPct, 1)}–${num(b.upperPct, 1)} %` : "—"}</Td>
                        <Td className={b?.outside ? "text-loss" : ""}>
                          {pp(d.diffPp)}
                          {b?.outside ? " · fuera de banda" : ""}
                        </Td>
                      </tr>
                    );
                  })}
                </Table>
                {(risk?.target || (toTarget && toTarget.amount > 0)) && (
                  <p className="max-w-prose text-[15px] leading-relaxed">
                    {risk?.target && `Con tu objetivo, la volatilidad anual sería del ${pct(risk.target.vol)} (hoy, ${pct(risk.volAnnual)}). `}
                    {toTarget && toTarget.amount > 0 &&
                      `Para llegar a él sin vender harían falta ${eur(toTarget.amount)} de aportaciones: ${[...toTarget.split.entries()]
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, x]) => `${eur(x)} a ${(KIND_LABEL[k] ?? k).toLowerCase()}`)
                        .join(", ")}.`}
                    {risk?.target && risk.target.missing.length > 0 && ` Sin activos todavía en: ${risk.target.missing.map((k) => (KIND_LABEL[k] ?? k).toLowerCase()).join(", ")} (no entran en el cálculo del riesgo).`}
                  </p>
                )}
              </>
            )}
            {coreDev.length > 0 && (
              <Table head={["Núcleo (fondo)", "Peso actual", "Objetivo", "Desviación"]}>
                {coreDev.map((d) => (
                  <tr key={d.id}>
                    <Td>{insName(d.id)}</Td>
                    <Td>{num(d.actualPct.toNumber(), 1)} %</Td>
                    <Td>{d.targetPct === null ? "sin objetivo" : `${num(d.targetPct.toNumber(), 1)} %`}</Td>
                    <Td className={ppCls(d.diffPp)}>{pp(d.diffPp)}</Td>
                  </tr>
                ))}
              </Table>
            )}
            {bucketDev.length > 0 && (
              <Table head={["Horizonte", "Peso actual", "Objetivo", "Desviación"]}>
                {bucketDev.map((d) => (
                  <tr key={d.id}>
                    <Td>{BUCKET_LABEL[d.id] ?? d.id}</Td>
                    <Td>{num(d.actualPct.toNumber(), 1)} %</Td>
                    <Td>{d.targetPct === null ? "sin objetivo" : `${num(d.targetPct.toNumber(), 1)} %`}</Td>
                    <Td className={ppCls(d.diffPp)}>{pp(d.diffPp)}</Td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="text-muted-foreground text-xs">Clases y horizontes: peso sobre el patrimonio total. Núcleo: peso de cada fondo sobre el total de los fondos. Banda de rebalanceo de las clases: ±5 pp o ±25 % del objetivo, lo que sea menor; fuera de ella toca corregir, primero con aportaciones. En núcleo y horizontes, ámbar ≥ 2 pp y rojo ≥ 5 pp.</p>
          </div>
        )}
      </Section>

      <Section title="Incidencias">
        {issues.length + stale.length === 0 ? (
          <p className="text-muted-foreground text-sm">Sin incidencias.</p>
        ) : (
          <ul className="flex flex-col text-sm">
            {stale.map((p) => (
              <li key={`s${p.instrument.id}`} className="border-b py-2.5 last:border-b-0">
                {shortName(p.instrument)}: el último precio es del {date(p.priceDate)} ({age(p.priceDate)} días). Pulsa «Actualizar precios» o revisa la fuente.
              </li>
            ))}
            {issues.slice(0, 50).map((i, k) => (
              <li key={`${i.txId}${k}`} className="border-b py-2.5 last:border-b-0">
                <span className="text-muted-foreground">[{i.code}]</span> {instruments.find((x) => x.id === i.instrumentId)?.ticker ?? ""} {i.message}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <p className="text-muted-foreground text-xs">Orientativo, solo seguimiento: no ejecuta órdenes ni sustituye a un asesor.</p>
    </>
  );
}
