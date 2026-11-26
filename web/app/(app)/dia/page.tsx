import { FunnelSection } from "@/components/funnel-section";
import { SubmitButton } from "@/components/submit-button";
import { EmptyState, List, ListRow, Monogram } from "@/components/ui/data";
import { Section, Stat } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { canRequest, requestStatus } from "@/lib/day-view";
import { dateShort, num } from "@/lib/format";
import { STAGES, type Stage, failedText, funnelCounts } from "@/lib/funnel";
import { requestDayView } from "./actions";

const STAGE_SHORT: Record<Stage, string> = { G: "elegibilidad", C: "selección", P: "retroceso", V: "vetos", S: "pasa todas" };

export default async function DayViewPage({ searchParams }: PageProps<"/dia">) {
  const sp = await searchParams;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  const [reqs, view, weeks] = await Promise.all([data.dayViewRequests(10), data.latestDayView(), data.weekDates()]);
  const now = new Date();
  const latest = reqs[0] ?? null;
  const check = canRequest(reqs, now);
  const week = weeks[0];
  const weekly = week ? await data.scoresAt(week) : [];
  const weekStage = new Map(weekly.map((r) => [r.symbol, r.funnel?.stage ?? null]));
  // Weeks published before ADR-0015 have no funnel: then there is nothing to compare against.
  const weekHasFunnel = weekly.some((r) => r.funnel);
  const weekText = (sym: string) => {
    const st = weekStage.get(sym);
    return st ? STAGE_SHORT[st] : "sin embudo";
  };
  const rows = view?.rows ?? [];
  const fc = funnelCounts(rows);
  const passing = rows.filter((r) => r.funnel?.stage === "S").sort((a, b) => (b.conv_rank ?? 0) - (a.conv_rank ?? 0));
  const rank = (st: Stage | null | undefined) => (st ? STAGES.indexOf(st) : -1);
  const advanced = (weekHasFunnel ? rows : [])
    .filter((r) => r.funnel && rank(r.funnel.stage) >= rank("P") && rank(r.funnel.stage) > rank(weekStage.get(r.symbol)))
    .sort((a, b) => rank(b.funnel?.stage) - rank(a.funnel?.stage) || (b.conv_rank ?? 0) - (a.conv_rank ?? 0));
  const names = await data.tickers([...new Set([...passing, ...advanced, ...rows.filter((r) => r.funnel && r.funnel.failed.length === 1).slice(0, 60)].map((r) => r.symbol))]);
  const nameOf = new Map(names.map((t) => [t.symbol, t.name]));

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Vista del día</h1>
      <p className="text-[15px] leading-relaxed">
        Calcula con el último cierre la elegibilidad, las puntuaciones, el embudo y el retroceso de todo el índice, con el mismo código que el semanal. Es <strong>solo informativa</strong>: las señales salen únicamente del semanal (lunes a las 8:00, con el cierre del viernes) y aquí no se registra nada.
      </p>

      {msg && (
        <p role="status" className={`rounded-lg px-4 py-3 text-sm ${/fall|error|no se pudo|ya hay|solo se permite/i.test(msg) ? "bg-warn-soft text-warn" : "bg-gain-soft text-gain"}`}>
          {msg}
        </p>
      )}

      <Section title="Petición" aside="Una al día">
        <p className="text-sm">{requestStatus(latest, now)}</p>
        <form action={requestDayView} className="flex flex-wrap items-center gap-3">
          {check.ok ? <SubmitButton pending="Guardando">Calcular vista del día</SubmitButton> : <span className="text-muted-foreground text-sm">{check.reason}</span>}
        </form>
        <p className="text-muted-foreground text-xs">
          El botón solo deja la petición en la base de datos. La calcula tu PC con la tarea «Radar vista del dia» (cada 15 minutos, con la sesión iniciada), que actualiza precios y fundamentales y avisa por Telegram al terminar. Sin la tarea, puedes lanzarla con doble clic en <code>scripts\Radar-vista-del-dia.cmd</code>.
        </p>
      </Section>

      {!view ? (
        <EmptyState title="Todavía no hay ninguna vista del día">Pídela con el botón y aparecerá aquí cuando el PC la calcule.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Cierre usado" value={dateShort(view.as_of)} hint={week ? `Último semanal: ${dateShort(week)}` : undefined} />
            <Stat label="Elegibles" value={fc?.reached.C ?? "—"} />
            <Stat label="Pasan C1–C4" value={fc?.reached.P ?? "—"} />
            <Stat label="Pasan todas las capas" value={fc?.reached.S ?? "—"} hint="No son señales" />
          </div>

          <Section title={`Pasan todas las capas hoy (${passing.length})`} aside="Candidatas si al cierre del viernes siguieran igual">
            {passing.length === 0 ? (
              <p className="text-muted-foreground text-sm">Ninguna con el cierre del {dateShort(view.as_of)}.</p>
            ) : (
              <List>
                {passing.map((r) => (
                  <ListRow
                    key={r.symbol}
                    href={`/ticker/${encodeURIComponent(r.symbol)}`}
                    lead={<Monogram text={r.symbol} />}
                    title={
                      <>
                        <span className="font-medium">{r.symbol}</span> <span className="text-muted-foreground">{nameOf.get(r.symbol) ?? ""}</span>
                      </>
                    }
                    meta={`En el semanal: ${weekText(r.symbol)}`}
                    sub={<span className="text-muted-foreground">ConvRank {num(r.conv_rank, 0)}</span>}
                  />
                ))}
              </List>
            )}
          </Section>

          {!weekHasFunnel && week && (
            <p className="text-muted-foreground text-sm">
              El semanal del {dateShort(week)} se publicó sin embudo (anterior a ADR-0015): la comparación «avanzan respecto al semanal» aparecerá a partir del próximo semanal.
            </p>
          )}

          {advanced.length > 0 && (
            <Section title={`Avanzan respecto al semanal (${advanced.length})`} aside="Llegan hoy al retroceso o más allá">
              <List>
                {advanced.slice(0, 30).map((r) => (
                  <ListRow
                    key={r.symbol}
                    href={`/ticker/${encodeURIComponent(r.symbol)}`}
                    lead={<Monogram text={r.symbol} />}
                    title={
                      <>
                        <span className="font-medium">{r.symbol}</span> <span className="text-muted-foreground">{nameOf.get(r.symbol) ?? ""}</span>
                      </>
                    }
                    meta={`Semanal: ${weekText(r.symbol)} → hoy: ${STAGE_SHORT[r.funnel?.stage ?? "G"]}`}
                    sub={r.funnel && r.funnel.failed.length > 0 ? <span className="text-muted-foreground">Falla {failedText(r.funnel)}</span> : undefined}
                  />
                ))}
              </List>
            </Section>
          )}

          <FunnelSection
            rows={rows}
            nameOf={nameOf}
            title="Embudo del día"
            aside={`Cierre del ${dateShort(view.as_of)}`}
            note="Mismas reglas y datos que el semanal, con el último cierre. Los límites del régimen y de la cartera (M5–M9) se aplican solo en el semanal."
          />
        </>
      )}
    </>
  );
}
