import Link from "next/link";
import { Section, Stat, Table, Td } from "@/components/ui-bits";
import { EmptyState, KeyValue } from "@/components/ui/data";
import * as data from "@/lib/data";
import { addDays, dateShort, eur, eurSigned, num, pct, pctSigned } from "@/lib/format";
import { addMonths, dueReviews } from "@/lib/journal";
import { resultR } from "@/lib/performance";
import { monthBounds, monthLabel, curveMonths, monthWindow, upToMonth } from "@/lib/wealth/monthly";
import { returnsOf, since } from "@/lib/wealth/returns";
import { riskReport } from "@/lib/wealth/risk-report";
import { wealthSummary } from "@/lib/wealth/summary";

const KIND_LABEL: Record<string, string> = { fondo: "Fondos", accion: "Acciones", etf: "ETF", cripto: "Cripto", efectivo: "Efectivo" };

/** Monthly review (P10): one page with the month's numbers, the target, the risk and what is coming. */
export default async function MonthlyReportPage({ searchParams }: PageProps<"/patrimonio/informe">) {
  const sp = await searchParams;
  const w = await wealthSummary();
  const months = curveMonths(w.curve);
  if (!months.length) {
    return (
      <>
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Informe mensual</h1>
        <EmptyState title="Todavía no hay histórico">Aparece cuando exista la curva semanal del patrimonio («Recalcular histórico» en Resumen).</EmptyState>
      </>
    );
  }
  const asked = typeof sp.mes === "string" && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : null;
  const today = w.today;
  const ym = asked && months.includes(asked) ? asked : (months.find((m) => m < today.slice(0, 7)) ?? (months[0] as string));
  const { from, to } = monthBounds(ym);
  const win = monthWindow(w.curve, ym);
  const month = returnsOf(win);
  const year = ym.slice(0, 4);
  const ytd = returnsOf(since(upToMonth(w.curve, ym), `${Number(year) - 1}-12-31`));
  const end = win[win.length - 1];
  const start = win.length > 1 ? win[0] : undefined;
  const isCurrent = ym === today.slice(0, 7);

  const [risk, sigs, entries, reviews] = await Promise.all([
    riskReport(w, { mu: 0.06, years: 1, classTargets: w.classTargets }).catch(() => null),
    data.signals({}),
    data.journal(),
    data.journalReviews(),
  ]);
  const monthSigs = sigs.filter((s) => s.as_of >= from && s.as_of <= to);
  const evs = await data.events(sigs.map((s) => s.id));
  const closedInMonth = sigs.flatMap((s) => {
    const ev = evs.filter((e) => e.signal_id === s.id);
    const c = ev.find((e) => e.type === "CLOSED");
    if (s.blocked_by !== null || !c || c.ts.slice(0, 10) < from || c.ts.slice(0, 10) > to) return [];
    const r = resultR(s, ev);
    return r === null ? [] : [{ symbol: s.symbol, r }];
  });
  const decisions = entries.filter((e) => e.decided_at >= from && e.decided_at <= to);
  const horizon = addDays(today, 30);
  const reviewsSoon = dueReviews(entries, reviews, horizon);
  const held = w.v.positions.filter((p) => p.instrument.kind === "accion" && p.instrument.ticker).map((p) => p.instrument.ticker as string);
  const earnings = (await data.upcomingEarnings(held, today)).filter((e) => e.date <= horizon);
  const devs = [...w.classDev, ...w.coreDev].filter((d) => d.diffPp !== null);
  const outOfBand = devs.filter((d) => Math.abs((d.diffPp as { toNumber: () => number }).toNumber()) >= 5);

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Informe de {monthLabel(ym)}</h1>
      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Mes">
        {months.slice(0, 12).map((m) => (
          <Link key={m} href={`/patrimonio/informe?mes=${m}`} className={m === ym ? "bg-foreground text-background rounded-full px-3 py-1" : "text-muted-foreground rounded-full border px-3 py-1 hover:text-foreground"}>
            {monthLabel(m).replace(" de ", " ")}
          </Link>
        ))}
      </nav>
      {isCurrent && <p className="text-muted-foreground text-sm">Mes en curso: cifras hasta el {dateShort(end?.date ?? today)}.</p>}

      <Section title="El mes en cifras">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Patrimonio al cierre" value={eur(end?.value ?? null)} hint={end ? dateShort(end.date) : undefined} />
          <Stat label="Aportado (neto)" value={eurSigned(start && end ? end.invested - start.invested : null)} />
          <Stat label="Ganancia del mes" value={eurSigned(month?.gain ?? null)} hint="sin contar lo aportado" />
          <Stat label="Rentabilidad de los activos" value={pctSigned(month?.twr ?? null)} hint={`tu dinero: ${pctSigned(month?.irr ?? null)}`} />
        </div>
        {ytd && (
          <KeyValue
            label={`En ${year} hasta este mes`}
            value={`${pctSigned(ytd.twrAnnual)} los activos · ${pctSigned(ytd.irr)} tu dinero`}
            hint={`ganancia ${eurSigned(ytd.gain)}`}
          />
        )}
      </Section>

      <Section title="Frente a tu objetivo (hoy)">
        {devs.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Sin objetivo definido. Fíjalo en <Link href="/patrimonio/objetivo" className="underline underline-offset-4">Objetivo</Link>.
          </p>
        ) : outOfBand.length === 0 ? (
          <p className="text-sm">Todo dentro de ±5 puntos del objetivo: no hace falta reequilibrar.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {outOfBand.map((d) => {
              const diff = (d.diffPp as { toNumber: () => number }).toNumber();
              const name = KIND_LABEL[d.id] ?? w.instruments.find((i) => i.id === d.id)?.name ?? d.id;
              return (
                <li key={d.id}>
                  {name}: {num(d.actualPct.toNumber(), 1)} % frente a un objetivo del {num((d.targetPct as { toNumber: () => number }).toNumber(), 1)} % ({diff > 0 ? "sobra" : "falta"} {num(Math.abs(diff), 1)} pp)
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">Con el reparto de hoy, no el de fin de mes. El detalle, en Resumen.</p>
      </Section>

      <Section title="Riesgo (hoy)">
        {risk ? (
          <>
            <p className="text-sm">
              Volatilidad anual del {pct(risk.volAnnual)}: en un mes malo (uno de cada veinte) podrías perder {eur(Math.abs(risk.mc.month1Loss5 * risk.total))} o más. Caída máxima del histórico: {pct(risk.dd.pct)}.
            </p>
            <Table head={["Activo", "Dinero", "Riesgo"]}>
              {risk.rows.slice(0, 3).map((r) => (
                <tr key={r.id}>
                  <Td>{r.name}</Td>
                  <Td>{pct(r.weight)}</Td>
                  <Td>{pct(r.riskShare)}</Td>
                </tr>
              ))}
            </Table>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">No se pudo calcular el riesgo (faltan precios).</p>
        )}
      </Section>

      <Section title="Radar y decisiones del mes">
        <KeyValue label="Señales del radar" value={`${monthSigs.filter((s) => s.blocked_by === null).length} operables · ${monthSigs.filter((s) => s.blocked_by !== null).length} sombras`} />
        <KeyValue
          label="Señales cerradas"
          value={closedInMonth.length ? closedInMonth.map((c) => `${c.symbol} ${c.r >= 0 ? "+" : "−"}${num(Math.abs(c.r), 2)} R`).join(" · ") : "ninguna"}
        />
        <KeyValue label="Decisiones apuntadas en el diario" value={decisions.length ? decisions.map((d) => `${d.action} ${d.symbol}`).join(" · ") : "ninguna"} />
      </Section>

      <Section title="Próximos 30 días">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {earnings.map((e) => (
            <li key={`${e.symbol}${e.date}`}>
              {e.symbol} presenta resultados el {dateShort(e.date)}
            </li>
          ))}
          {reviewsSoon.map((r) => (
            <li key={`${r.entry.id}:${r.months}`}>
              Revisar en el <Link href="/patrimonio/diario" className="underline underline-offset-4">diario</Link> la {r.entry.action} de {r.entry.symbol} ({r.months} meses, desde el {dateShort(r.due)})
            </li>
          ))}
          {earnings.length === 0 && reviewsSoon.length === 0 && <li className="text-muted-foreground list-none">Nada programado.</li>}
        </ul>
        <p className="text-muted-foreground text-xs">
          Siguiente informe: {monthLabel(addMonths(`${ym}-01`, 1).slice(0, 7))}. Revisar una vez al mes, con las mismas cifras, ayuda más que mirar cada día.
        </p>
      </Section>
    </>
  );
}
