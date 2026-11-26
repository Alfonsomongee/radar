import Link from "next/link";
import { notFound } from "next/navigation";
import { SignalCard } from "@/components/signal-card";
import { EmptyState, List, ListRow, Monogram } from "@/components/ui/data";
import { RegimeBadge, Section, Stat } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { date, dateShort, daysBefore, isIsoDate, num, pct } from "@/lib/format";
import { ENTRY_LABEL } from "@/lib/signal-view";
import { REGIMES, isRegimeState } from "@/lib/strategy";
import { nearestSetups } from "@/lib/universe";
import { FunnelSection } from "@/components/funnel-section";
import { FLAG_SHORT, oneAway } from "@/lib/funnel";
import { reviewHeadline } from "@/lib/review";

type Dq = {
  errors?: number;
  flags?: number;
  warnings?: number;
  stats?: Record<string, number>;
  issues?: { severity?: string; check?: string; detail?: string; symbol?: string | null }[];
};

export default async function WeekPage({ params }: PageProps<"/semana/[fecha]">) {
  const { fecha } = await params;
  if (!isIsoDate(fecha)) notFound();
  const [regime, dates] = await Promise.all([data.regimeAt(fecha), data.weekDates()]);
  if (!regime) notFound();
  const prev = dates.find((d) => d < fecha);
  const [sigs, wl, scores, prevScores, runs] = await Promise.all([
    data.signals({ asOf: fecha }),
    data.watchlist(fecha),
    data.scoresAt(fecha),
    prev ? data.scoresAt(prev) : Promise.resolve([]),
    data.latestRuns(60),
  ]);
  const syms = [...new Set([...sigs.map((s) => s.symbol), ...wl.map((w) => w.symbol)])];
  const near = oneAway(scores).sort((a, b) => (b.conv_rank ?? 0) - (a.conv_rank ?? 0));
  const [names, closes, forensic, reviews] = await Promise.all([
    data.tickers([...new Set([...syms, ...near.map((r) => r.symbol)])]),
    data.closes(sigs.map((s) => s.symbol), daysBefore(fecha, 95)),
    data.forensicFlags(syms, 400),
    data.reviewsFor(sigs.filter((s) => s.blocked_by === null).map((s) => s.id)),
  ]);
  const reviewOf = new Map(reviews.map((r) => [r.signal_id, r]));
  const nameOf = new Map(names.map((t) => [t.symbol, t.name]));
  const run = runs.find((r) => r.kind === "weekly" && r.as_of === fecha);
  const dq = (run?.dq_report ?? null) as Dq | null;
  const operable = sigs.filter((s) => s.blocked_by === null);
  const blocked = sigs.filter((s) => s.blocked_by !== null);
  const elig = new Set(scores.filter((s) => s.eligible).map((s) => s.symbol));
  const prevElig = new Set(prevScores.filter((s) => s.eligible).map((s) => s.symbol));
  const added = [...elig].filter((s) => !prevElig.has(s)).sort();
  const removed = [...prevElig].filter((s) => !elig.has(s)).sort();
  const i = dates.indexOf(fecha);
  const maxNew = isRegimeState(regime.state) ? REGIMES[regime.state].maxNewPerWeek : null;
  const watch = nearestSetups(wl, wl.length);
  const ctxOf = new Map(scores.map((r) => [r.symbol, r.context ?? null]));
  const alarms = new Set(forensic.filter((x) => !x.file_date || x.file_date <= fecha).map((x) => x.symbol));
  const flagsOf = (sym: string) => [...(ctxOf.get(sym)?.flags ?? []), ...(alarms.has(sym) ? ["forensic"] : [])];
  const flagged = syms.map((sym) => [sym, flagsOf(sym)] as const).filter(([, f]) => f.length > 0);
  const series = (sym: string) => (closes[sym] ?? []).filter((c) => c.date <= fecha).slice(-60).map((c) => c.close);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Semana del {dateShort(fecha)}</h1>
        <RegimeBadge state={regime.state} />
        <span className="text-muted-foreground ml-auto flex gap-4 text-sm [&_a]:hover:text-foreground">
          {dates[i + 1] && <Link href={`/semana/${dates[i + 1]}`}>← {dateShort(dates[i + 1])}</Link>}
          {i > 0 && <Link href={`/semana/${dates[i - 1]}`}>{dateShort(dates[i - 1])} →</Link>}
        </span>
      </div>

      <p className="text-[15px] leading-relaxed">
        {maxNew === 0 ? "El régimen no permite entradas nuevas esta semana." : `El régimen permite hasta ${maxNew} entradas nuevas.`}{" "}
        {operable.length === 0 ? "No hay señales operables" : `${operable.length} ${operable.length === 1 ? "señal operable" : "señales operables"}`}
        {blocked.length > 0 ? ` y ${blocked.length} ${blocked.length === 1 ? "sombra" : "sombras"}` : ""}; {wl.length} valores en vigilancia.
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Elegibles" value={elig.size} hint={prev ? `${added.length} altas, ${removed.length} bajas` : undefined} />
        <Stat label="Amplitud (sobre SMA200)" value={pct(regime.breadth)} />
        <Stat label="SPY frente a su SMA200" value={regime.spy_close && regime.spy_sma200 ? pct(regime.spy_close / regime.spy_sma200 - 1) : "—"} hint={`${num(regime.spy_close)} / ${num(regime.spy_sma200)}`} />
        <Stat label="Señales / sombras" value={`${operable.length} / ${blocked.length}`} />
      </div>

      <Section title="Señales">
        {operable.length === 0 ? (
          <EmptyState title="Sin señales operables esta semana">Ningún valor elegible cumplió a la vez la selección (C1–C4), el retroceso (P1–P4) y los vetos.</EmptyState>
        ) : (
          <div className="flex flex-col gap-4">
            {operable.map((s) => (
              <SignalCard key={s.id} s={s} name={nameOf.get(s.symbol)} closes={series(s.symbol)} />
            ))}
          </div>
        )}
      </Section>

      {reviews.length > 0 && (
        <Section title="Revisión crítica (IA)" aside="Abogado del diablo; informativa (O4)">
          <List>
            {operable.map((s) => {
              const r = reviewOf.get(s.id);
              return (
                <ListRow
                  key={s.id}
                  href={`/ticker/${encodeURIComponent(s.symbol)}`}
                  lead={<Monogram text={s.symbol} />}
                  title={<span className="font-medium">{s.symbol}</span>}
                  meta={r ? reviewHeadline(r.review) : "Sin revisión"}
                  sub={r?.review ? <span className="text-muted-foreground">{r.review.strongest}</span> : undefined}
                />
              );
            })}
          </List>
          <p className="text-muted-foreground text-xs">Razones para no ejecutar halladas en el último 10-Q, los 8-K recientes, las noticias y los avisos del radar. No cambian la señal; si no la ejecutas, anota el motivo en el diario.</p>
        </Section>
      )}

      {blocked.length > 0 && (
        <Section title="Sombras (bloqueadas)">
          <div className="flex flex-col gap-4">
            {blocked.map((s) => (
              <SignalCard key={s.id} s={s} name={nameOf.get(s.symbol)} closes={series(s.symbol)} />
            ))}
          </div>
        </Section>
      )}

      {flagged.length > 0 && (
        <Section title="Avisos de contexto" aside="Informativos: no cambian ninguna señal (ADR-0015)">
          <List>
            {flagged.map(([sym, f]) => (
              <ListRow
                key={sym}
                href={`/ticker/${encodeURIComponent(sym)}`}
                lead={<Monogram text={sym} />}
                title={
                  <>
                    <span className="font-medium">{sym}</span> <span className="text-muted-foreground">{nameOf.get(sym) ?? ""}</span>
                  </>
                }
                value={<span className="text-warn">{f.map((x) => FLAG_SHORT[x] ?? x).join(" · ")}</span>}
              />
            ))}
          </List>
        </Section>
      )}

      <FunnelSection
        rows={scores}
        nameOf={nameOf}
        title="Embudo de la semana"
        aside="Dónde se queda cada empresa"
        note="Las empresas en vigilancia ya cumplen la selección; aquí se ve también qué frena al resto. Los límites del régimen y de la cartera (M5–M9) pueden dejar una candidata en sombra."
      />

      <Section title={`Vigilancia (${wl.length})`} aside="Cumplen C1–C4; les falta parte del retroceso">
        {watch.length === 0 ? (
          <p className="text-muted-foreground text-sm">Vacía.</p>
        ) : (
          <List>
            {watch.map((w) => {
              const miss = w.missing_rules ?? [];
              return (
                <ListRow
                  key={w.symbol}
                  href={`/ticker/${encodeURIComponent(w.symbol)}`}
                  lead={<Monogram text={w.symbol} />}
                  title={
                    <>
                      <span className="font-medium">{w.symbol}</span> <span className="text-muted-foreground">{nameOf.get(w.symbol) ?? ""}</span>
                    </>
                  }
                  meta={
                    Object.values(w.distance ?? {})
                      .map((d) => d.text)
                      .filter(Boolean)
                      .join(" · ") || "—"
                  }
                  value={<span title={miss.map((m) => `${m}: ${ENTRY_LABEL[m] ?? m}`).join("\n")}>{miss.length === 1 ? `Falta ${miss[0]}` : `Faltan ${miss.join(", ")}`}</span>}
                  sub={<span className="text-muted-foreground">ConvRank {num(w.conv_rank, 0)}</span>}
                />
              );
            })}
          </List>
        )}
      </Section>

      {prev && (
        <Section title={`Universo elegible frente al ${dateShort(prev)}`}>
          <div className="flex flex-col gap-2 text-sm">
            {[
              ["Entran", added],
              ["Salen", removed],
            ].map(([label, xs]) => (
              <p key={label as string}>
                <span className="text-muted-foreground">
                  {label as string} ({(xs as string[]).length}):{" "}
                </span>
                {(xs as string[]).length === 0
                  ? "—"
                  : (xs as string[]).map((s, j) => (
                      <span key={s}>
                        {j > 0 && ", "}
                        <Link href={`/ticker/${encodeURIComponent(s)}`} className="underline-offset-4 hover:underline">
                          {s}
                        </Link>
                      </span>
                    ))}
              </p>
            ))}
          </div>
        </Section>
      )}

      <details className="group border-t pt-4">
        <summary className="cursor-pointer text-sm">
          Calidad de datos{dq ? `: ${dq.errors ?? 0} errores, ${dq.flags ?? 0} banderas, ${dq.warnings ?? 0} avisos` : ""}
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          {dq ? (
            <>
              {dq.stats && Object.keys(dq.stats).length > 0 && (
                <p className="text-muted-foreground text-xs">
                  {Object.entries(dq.stats)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ")}
                </p>
              )}
              <ul className="flex flex-col text-sm">
                {(dq.issues ?? [])
                  .filter((x) => x.severity !== "info")
                  .slice(0, 30)
                  .map((x, j) => (
                    <li key={j} className="border-b py-1.5 last:border-b-0">
                      <span className={x.severity === "error" ? "text-loss" : "text-warn"}>{x.severity}</span> {x.check} {x.symbol ? `${x.symbol}: ` : ""}
                      {x.detail}
                    </li>
                  ))}
              </ul>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">Sin informe de calidad de datos para esta semana ({date(fecha)}).</p>
          )}
        </div>
      </details>
    </>
  );
}
