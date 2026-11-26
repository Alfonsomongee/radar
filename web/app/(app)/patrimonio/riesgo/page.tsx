import Form from "next/form";
import Link from "next/link";
import { FanChart } from "@/components/fan-chart";
import { EmptyState, KeyValue, List, ListRow, Segmented } from "@/components/ui/data";
import { SubmitButton } from "@/components/submit-button";
import { Section, inputCls } from "@/components/ui-bits";
import { dateShort, eur, eurSigned, num, pct, pctSigned } from "@/lib/format";
import { FACTOR_LABEL, FACTORS, styleTilts } from "@/lib/factors";
import { riskReport } from "@/lib/wealth/risk-report";
import { wealthSummary } from "@/lib/wealth/summary";

export const metadata = { title: "Riesgo del patrimonio" };

const KIND_LABEL: Record<string, string> = { fondo: "Fondos", accion: "Acciones", etf: "ETF", cripto: "Cripto", efectivo: "Efectivo" };
const MU = { "4": 0.04, "6": 0.06, "8": 0.08, "12": 0.12 } as const;

function amount(x: unknown): number | undefined {
  const n = typeof x === "string" && x.trim() ? Number(x.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : undefined;
}

export default async function RiskPage({ searchParams }: PageProps<"/patrimonio/riesgo">) {
  const sp = await searchParams;
  const muKey = typeof sp.mu === "string" && sp.mu in MU ? (sp.mu as keyof typeof MU) : "6";
  const typed = amount(sp.aporte);
  const w = await wealthSummary();
  const r = await riskReport(w, { mu: MU[muKey], monthly: typed, classTargets: w.classTargets });
  if (!r) {
    return (
      <>
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Riesgo del patrimonio</h1>
        <EmptyState title="Faltan precios">Pulsa «Actualizar precios» en Patrimonio: hace falta el histórico de SPY y del cambio euro-dólar.</EmptyState>
      </>
    );
  }
  const top = r.rows[0];
  const crypto = r.rows.filter((x) => x.kind === "cripto").reduce((a, x) => ({ weight: a.weight + x.weight, risk: a.risk + x.riskShare }), { weight: 0, risk: 0 });
  const loss1m = r.mc.month1Loss5 * r.total;
  const at = (y: number) => ({ p5: r.mc.p5[y] ?? 0, p50: r.mc.p50[y] ?? 0, p95: r.mc.p95[y] ?? 0, inv: r.mc.invested[y] ?? 0 });
  const y5 = at(5);
  const y10 = at(10);
  const qs = (mu: string) => `/patrimonio/riesgo?mu=${mu}${typed !== undefined ? `&aporte=${typed}` : ""}`;

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Riesgo del patrimonio</h1>
      <p className="max-w-prose text-[15px] leading-relaxed">
        Con el reparto de hoy ({eur(r.total)}), la volatilidad anual habría sido del {pct(r.volAnnual)} desde {dateShort(r.from)}. En un mes malo (uno de cada veinte) podrías perder {eur(Math.abs(loss1m))} o más.
        {crypto.weight > 0.05
          ? ` Las criptomonedas son el ${pct(crypto.weight)} del dinero y ponen el ${pct(crypto.risk)} del riesgo.`
          : top && top.riskShare > top.weight * 1.5
            ? ` ${top.name} pone el ${pct(top.riskShare)} del riesgo con el ${pct(top.weight)} del dinero.`
            : ""}
      </p>

      <div className="grid gap-x-10 md:grid-cols-2">
        <div>
          <KeyValue label="Volatilidad anual" value={pct(r.volAnnual)} />
          <KeyValue label="Pérdida en un mes malo (5 %)" value={eurSigned(loss1m)} hint={pctSigned(r.mc.month1Loss5)} />
        </div>
        <div>
          <KeyValue label="Peor caída desde un máximo" value={pctSigned(r.dd.pct)} hint={r.dd.to ? `${dateShort(r.dd.from)} → ${dateShort(r.dd.to)}` : undefined} />
          <KeyValue label="Peor semana" value={pctSigned(r.worstWeek.r)} hint={r.worstWeek.date ? dateShort(r.worstWeek.date) : undefined} />
        </div>
      </div>

      <Section title="Quién pone el riesgo" aside="Parte de la varianza de la cartera">
        <ul className="flex flex-col">
          {r.rows
            .filter((x) => x.kind !== "efectivo" || x.weight > 0.01)
            .map((x) => (
              <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b py-3 last:border-b-0 md:grid-cols-[14rem_minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <div className="truncate text-[15px]">{x.name}</div>
                  <div className="text-muted-foreground text-[13px]">
                    volatilidad {pct(x.vol)}
                    {x.beta !== null && x.kind !== "efectivo" ? ` · beta ${x.beta.toLocaleString("es-ES", { maximumFractionDigits: 2 })}` : ""}
                  </div>
                </div>
                <div className="col-span-2 flex flex-col gap-1 md:col-span-1" aria-hidden>
                  <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                    <div className="bg-foreground/35 h-full" style={{ width: `${Math.min(100, 100 * x.weight)}%` }} />
                  </div>
                  <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                    <div className="bg-foreground h-full" style={{ width: `${Math.min(100, Math.max(0, 100 * x.riskShare))}%` }} />
                  </div>
                </div>
                <div className="row-start-1 text-right text-[13px] tabular-nums md:row-start-auto">
                  <div className="text-muted-foreground">{pct(x.weight)} del dinero</div>
                  <div>{pct(x.riskShare)} del riesgo</div>
                </div>
              </li>
            ))}
        </ul>
        <p className="text-muted-foreground text-xs">Barra clara: peso en euros. Barra oscura: parte del riesgo (contribución a la varianza, con las correlaciones). Un activo que se mueve con el resto pone más riesgo que su peso.</p>
      </Section>

      <Section title="Por clase de activo" aside={r.target ? "Hoy y con tu objetivo" : undefined}>
        <div>
          {r.classNow.map((c) => {
            const t = r.target?.byClass.find((x) => x.cls === c.cls);
            return (
              <KeyValue
                key={c.cls}
                label={KIND_LABEL[c.cls] ?? c.cls}
                value={`${pct(c.weight)} del dinero · ${pct(c.risk)} del riesgo`}
                hint={t ? `→ ${pct(t.weight)} · ${pct(t.risk)}` : undefined}
              />
            );
          })}
        </div>
        {r.target ? (
          <p className="text-sm">
            Con tu objetivo por clases, la volatilidad anual pasaría del {pct(r.volAnnual)} al {pct(r.target.vol)}.
            {r.target.missing.length > 0 && ` Las clases sin activos todavía (${r.target.missing.map((k) => (KIND_LABEL[k] ?? k).toLowerCase()).join(", ")}) no entran en el cálculo.`}
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            Define un objetivo por clases en <Link href="/patrimonio/objetivo" className="underline underline-offset-4">Objetivo</Link> para ver el riesgo que tendrías con él.
          </p>
        )}
      </Section>

      <Section title="Si se repitiera…" aside="Mismo reparto, movimientos reales del episodio">
        <List>
          {r.historical.map((h) => (
            <ListRow
              key={h.key}
              title={h.label}
              meta={`${dateShort(h.from)} → ${dateShort(h.to)}${h.approx.length ? ` · aproximado para ${h.approx.join(", ")}` : ""}`}
              value={<span className={h.eur < 0 ? "text-loss" : h.eur > 0 ? "text-gain" : ""}>{eurSigned(h.eur)}</span>}
              sub={<span className="text-muted-foreground">{pctSigned(h.pct)}</span>}
            />
          ))}
        </List>
      </Section>

      <Section title="Y si…">
        <List>
          {r.hypothetical.map((h) => (
            <ListRow key={h.label} title={h.label} value={<span className={h.eur < 0 ? "text-loss" : ""}>{eurSigned(h.eur)}</span>} sub={<span className="text-muted-foreground">{pctSigned(h.pct)}</span>} />
          ))}
        </List>
        <p className="text-muted-foreground text-xs">Las caídas de la bolsa se trasladan a cada activo con su beta semanal frente al S&P 500 en euros; el efectivo no se mueve.</p>
      </Section>

      {r.style.rows.length > 0 && (
        <Section title="Estilo de lo que tienes" aside="Factores de Fama y French, mercados desarrollados">
          {r.style.equityLoadings && (
            <p className="max-w-prose text-[15px] leading-relaxed">
              Tu parte de bolsa ({pct(r.style.equityShare)} del patrimonio) se mueve un {num(r.style.equityLoadings.mkt_rf, 2)} por cada 1 del mercado desarrollado
              {(() => {
                const t = styleTilts(r.style.equityLoadings);
                return t.length ? `, con inclinación hacia ${t.join(" y ")}.` : ", sin inclinaciones de estilo marcadas.";
              })()}
            </p>
          )}
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-muted-foreground border-b text-left text-[13px]">
                  <th className="py-2 pr-3 font-normal">Activo</th>
                  {FACTORS.map((k) => (
                    <th key={k} className="px-2 py-2 text-right font-normal">
                      {FACTOR_LABEL[k]}
                    </th>
                  ))}
                  <th className="py-2 pl-2 text-right font-normal">Explicado</th>
                </tr>
              </thead>
              <tbody>
                {r.style.rows.map((x) => (
                  <tr key={x.id} className="border-b last:border-b-0">
                    <td className="max-w-48 truncate py-2.5 pr-3">{x.name}</td>
                    {FACTORS.map((k) => {
                      const sig = Math.abs(x.e.t[k]) >= 2;
                      return (
                        <td key={k} className={`px-2 py-2.5 text-right ${sig ? "" : "text-muted-foreground/60"}`} title={`t = ${num(x.e.t[k], 1)}`}>
                          {num(x.e.loadings[k], 2)}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pl-2 text-right">{pct(x.e.r2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground text-xs">
            Regresión semanal de la rentabilidad en dólares de cada activo (menos el tipo sin riesgo) sobre los seis factores, con todo su histórico de precios hasta {dateShort(r.style.to)} (la biblioteca se publica con un mes de retraso). En gris, cargas no significativas (|t| &lt; 2). «Explicado» es el R²: en cripto es bajo porque los factores de acciones apenas explican sus movimientos. Tamaño positivo = empresas pequeñas; Valor negativo = crecimiento; Inversión negativa = empresas que invierten mucho.
          </p>
        </Section>
      )}

      <Section
        title="Los próximos 10 años"
        aside={
          <Segmented
            label="Rentabilidad esperada"
            active={muKey}
            items={Object.keys(MU).map((k) => ({ key: k, label: `${k} % al año`, href: qs(k) }))}
          />
        }
      >
        <Form key={`${muKey}-${typed ?? ""}`} action="/patrimonio/riesgo" className="flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="mu" value={muKey} />
          <label className="flex flex-col gap-1">
            Aportación mensual (€)
            <input name="aporte" inputMode="decimal" defaultValue={Math.round(r.monthly)} className={`${inputCls} w-32`} />
          </label>
          <SubmitButton pending="Recalculando" className="h-10 rounded-full border px-4 disabled:opacity-60">
            Recalcular
          </SubmitButton>
          {typed === undefined && <span className="text-muted-foreground pb-2.5 text-xs">Por defecto, tu media de los últimos 12 meses.</span>}
        </Form>
        <FanChart mc={r.mc} />
        <div className="text-muted-foreground flex flex-wrap gap-x-4 text-xs">
          <span>— mediana</span>
          <span>banda oscura: la mitad central de los casos</span>
          <span>banda clara: 9 de cada 10</span>
          <span>┄ dinero aportado</span>
        </div>
        <div className="grid gap-x-10 md:grid-cols-2">
          {[
            ["En 5 años", y5],
            ["En 10 años", y10],
          ].map(([label, v]) => {
            const x = v as ReturnType<typeof at>;
            return (
              <div key={label as string}>
                <div className="pt-2 text-[15px]">{label as string}</div>
                <KeyValue label="Caso malo (5 %)" value={eur(x.p5)} />
                <KeyValue label="Caso central" value={eur(x.p50)} />
                <KeyValue label="Caso bueno (95 %)" value={eur(x.p95)} />
                <KeyValue label="Dinero aportado" value={eur(x.inv)} />
              </div>
            );
          })}
        </div>
        <p className="max-w-prose text-sm">
          En el {pct(r.mc.belowInvested)} de los casos acabarías dentro de 10 años con menos dinero del que habrás aportado.
          {r.volAnnual >= 0.25
            ? ` Con una volatilidad del ${pct(r.volAnnual)}, el caso central crece bastante menos que la rentabilidad esperada: las caídas grandes cuestan más de recuperar que lo que suben las subidas (unos ${pct((r.volAnnual * r.volAnnual) / 2)} al año de «arrastre de volatilidad»).`
            : ""}
        </p>
      </Section>

      <details className="border-t pt-4 text-sm">
        <summary className="cursor-pointer">Cómo se calcula</summary>
        <div className="text-muted-foreground mt-3 flex max-w-prose flex-col gap-2">
          <p>
            Rentabilidades semanales (viernes) en euros de cada activo que tienes hoy, desde {dateShort(r.from)} ({r.weeks} semanas), con los pesos actuales. Los activos en dólares se pasan a euros con el cambio del BCE.
          </p>
          {r.proxied.length > 0 && (
            <p>
              Antes de que existan sus precios, {r.proxied.map((x) => `${x.name} (${x.proxiedWeeks} semanas)`).join(", ")} se aproxima con su beta frente al S&P 500 en euros: esas semanas no recogen su riesgo propio, así que la volatilidad real puede ser algo mayor.
            </p>
          )}
          <p>
            Proyección: 2.000 trayectorias mensuales con la volatilidad de arriba, colas gruesas (t de Student, 5 grados de libertad) y una rentabilidad esperada que eliges tú ({pct(r.mu)} al año); la historia reciente no sirve para estimarla. Aportación al final de cada mes. Sin impuestos, comisiones ni inflación. Es una descripción del riesgo, no una recomendación.
          </p>
        </div>
      </details>
    </>
  );
}
