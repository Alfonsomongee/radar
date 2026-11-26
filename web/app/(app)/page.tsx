import Link from "next/link";
import type { ReactNode } from "react";
import { LineChart } from "@/components/line-chart";
import { Delta, EmptyState, Figure, List, ListRow, Monogram, Segmented } from "@/components/ui/data";
import { RegimeBadge, Section } from "@/components/ui-bits";
import { filingTitle, filingWeight } from "@/lib/company";
import * as data from "@/lib/data";
import { addDays, dateShort, eur, eurSigned, num, pct, pctSigned } from "@/lib/format";
import { worstStatus } from "@/lib/health";
import { loadHealth } from "@/lib/health-data";
import { signalState } from "@/lib/signals";
import { withoutThesis } from "@/lib/theses";
import { shortName } from "@/lib/wealth/names";
import { inPeriod, parsePeriod, PERIOD_TEXT, PERIODS, periodChange } from "@/lib/wealth/period";
import { nearestSetups } from "@/lib/universe";
import { wealthSummary } from "@/lib/wealth/summary";

export const metadata = { title: "Inicio" };

const PROFILE: Record<string, string> = { nucleo: "Núcleo", radar: "Radar", libre: "Libre" };
const TIME: Record<string, string> = { bmo: "antes de la apertura", amc: "tras el cierre", dmh: "durante la sesión" };

type Item = { key: string; tone: "loss" | "warn" | "info"; text: ReactNode; href?: string };

export default async function Home({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  const period = parsePeriod(sp.p);
  const today = new Date().toISOString().slice(0, 10);
  const [w, regime, runs, health] = await Promise.all([wealthSummary(), data.latestRegime(), data.latestRuns(5), loadHealth().catch(() => null)]);
  const weekly = runs.find((r) => r.kind === "weekly");
  const t = weekly?.as_of ?? null;

  const [weekSignals, recent, wl, eligible, real] = t
    ? await Promise.all([data.signals({ asOf: t }), data.signals({}), data.watchlist(t), data.eligibleCount(t), data.positions("open")])
    : [[], [], [], 0, []];
  const live = recent.filter((s) => t && s.as_of >= addDays(t, -400));
  const [evs, theses] = await Promise.all([data.events(live.map((s) => s.id)), data.theses(real.map((p) => p.id))]);
  const states = new Map(live.map((s) => [s.id, signalState(s.stop0, evs.filter((e) => e.signal_id === s.id))]));
  const model = live.filter((s) => s.blocked_by === null && states.get(s.id)?.status === "abierta");
  const pending = live.filter((s) => s.blocked_by === null && states.get(s.id)?.status === "pendiente");
  const operable = weekSignals.filter((s) => s.blocked_by === null);

  // Events in the next 14 days for what you own (wealth stocks) and what the radar holds.
  const held = w.v.positions.filter((p) => p.instrument.kind === "accion" && p.instrument.ticker).map((p) => p.instrument.ticker as string);
  const symbols = [...new Set([...held, ...real.map((p) => p.symbol), ...model.map((s) => s.symbol), ...pending.map((s) => s.symbol)])];
  const [earnings, closes, sec] = await Promise.all([data.upcomingEarnings(symbols, today), data.lastCloses(real.map((p) => p.symbol)), data.recentEvents(symbols, addDays(today, -10))]);
  const soon = earnings.filter((e) => e.date <= addDays(today, 14));

  const items: Item[] = [];
  if (health && worstStatus(health) !== "ok") {
    for (const c of health.filter((c) => c.status === "error" || c.status === "aviso")) items.push({ key: `h${c.id}`, tone: c.status === "error" ? "loss" : "warn", text: c.action ? `${c.label}: ${c.action}` : c.label, href: "/estado" });
  }
  for (const f of sec) {
    const w = filingWeight(f);
    if (w !== "routine") items.push({ key: `f${f.accession_no}${f.symbol}`, tone: w === "serious" ? "warn" : "info", text: `${f.symbol}, ${dateShort(f.filed_at ?? f.accepted_at.slice(0, 10), false)}: ${filingTitle(f).replace(/^Hecho relevante: /, "")} (8-K)`, href: f.url });
  }
  for (const e of soon) items.push({ key: `e${e.symbol}${e.date}`, tone: "info", text: `${e.symbol} publica resultados el ${dateShort(e.date, false)}${e.time && TIME[e.time] ? `, ${TIME[e.time]}` : ""}`, href: `/ticker/${e.symbol}` });
  for (const s of operable) items.push({ key: `s${s.id}`, tone: "info", text: `Señal nueva del radar: ${s.symbol}`, href: `/ticker/${s.symbol}` });
  for (const p of real) {
    const c = closes[p.symbol]?.close;
    if (c !== undefined && p.stop_current !== null && c <= p.stop_current * 1.02) items.push({ key: `st${p.id}`, tone: "loss", text: `${p.symbol}: el cierre está a menos del 2 % del stop`, href: "/cartera" });
  }
  for (const p of withoutThesis(real, theses)) items.push({ key: `th${p.id}`, tone: "warn", text: `${p.symbol}: sin tesis ni invalidadores`, href: "/cartera" });
  for (const p of w.stale) items.push({ key: `p${p.instrument.id}`, tone: "warn", text: `${shortName(p.instrument)}: precio de hace ${w.age(p.priceDate)} días`, href: "/patrimonio" });
  if (w.curveStale) items.push({ key: "curve", tone: "warn", text: "La curva del patrimonio tiene más de 7 días: «Recalcular histórico»", href: "/patrimonio" });

  const points = inPeriod(w.curve, period);
  const change = periodChange(points);
  const total = w.total.toNumber();
  const positions = [...w.v.positions].filter((p) => p.valueEur && !p.valueEur.isZero()).sort((a, b) => (b.valueEur?.toNumber() ?? 0) - (a.valueEur?.toNumber() ?? 0));

  return (
    <>
      <h1 className="sr-only">Inicio</h1>
      <section className="flex flex-col gap-5">
        <Figure
          label="Patrimonio"
          value={eur(total)}
          change={
            change ? (
              <span>
                <Delta value={change.gain}>
                  {eurSigned(change.gain)} · {pctSigned(change.pct)}
                </Delta>{" "}
                <span className="text-muted-foreground">{PERIOD_TEXT[period]}, sin contar aportaciones</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Aún no hay histórico para comparar.</span>
            )
          }
        />
        {points.length >= 2 && (
          <LineChart
            height={220}
            lines={[
              { title: "Valor", color: "ink", points: points.map((c) => ({ date: c.date, value: c.value })) },
              { title: "Aportado", color: "faint", points: points.map((c) => ({ date: c.date, value: c.invested })) },
            ]}
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Periodo" active={period} items={PERIODS.map((p) => ({ key: p.key, label: p.label, href: `/?p=${p.key}` }))} />
          <span className="text-muted-foreground text-[13px]">Gris: dinero aportado neto{change ? ` · hasta ${dateShort(change.to)}` : ""}</span>
        </div>
      </section>

      <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-10">
          <Section title="Hoy">
            {items.length === 0 ? (
              <EmptyState title="Nada pendiente">Sin resultados de tus valores en 14 días, sin señales nuevas y el sistema al día.</EmptyState>
            ) : (
              <List>
                {items.map((i) => (
                  <ListRow key={i.key} href={i.href} lead={<span aria-hidden className={`size-2 shrink-0 rounded-full ${i.tone === "loss" ? "bg-loss" : i.tone === "warn" ? "bg-warn" : "bg-foreground"}`} />} title={<span className="whitespace-normal">{i.text}</span>} />
                ))}
              </List>
            )}
          </Section>

          <Section title="Radar" aside={t ? <Link href={`/semana/${t}`}>Semana del {dateShort(t, false)}</Link> : undefined}>
            {!regime || !t ? (
              <EmptyState title="Sin ejecución semanal publicada">Lánzala con «Radar-semanal.cmd» en tu PC.</EmptyState>
            ) : (
              <List>
                <ListRow href="/regimen" title={<RegimeBadge state={regime.state} />} meta={`SPY ${num(regime.spy_close)} · amplitud ${pct(regime.breadth)}`} value={`${eligible}`} sub={<span className="text-muted-foreground">elegibles</span>} />
                <ListRow href={`/semana/${t}`} title={operable.length === 1 ? "1 señal nueva" : `${operable.length} señales nuevas`} meta={`${wl.length} valores en vigilancia`} />
                {nearestSetups(wl, 3).map((x) => (
                  <ListRow key={x.symbol} href={`/ticker/${x.symbol}`} lead={<Monogram text={x.symbol} />} title={`${x.symbol} cerca del setup`} meta={Object.values(x.distance ?? {}).map((d) => d.text).filter(Boolean).join(" · ") || `falta ${(x.missing_rules ?? []).join(", ")}`} />
                ))}
                {(model.length > 0 || pending.length > 0) && <ListRow href="/senales" title={`Cartera modelo: ${model.length} abiertas`} meta={`${pending.length} órdenes pendientes`} />}
                {real.length > 0 && <ListRow href="/cartera" title={`Posiciones del radar: ${real.length}`} meta="Stops y tesis en Cartera" />}
              </List>
            )}
          </Section>
        </div>

        <Section title="Posiciones" aside={<Link href="/patrimonio">Ver todo</Link>}>
          {positions.length === 0 ? (
            <EmptyState title="Sin posiciones" action={<Link href="/patrimonio/nuevo" className="underline underline-offset-4">Registrar un movimiento</Link>} />
          ) : (
            <List>
              {positions.map((p) => {
                const value = p.valueEur?.toNumber() ?? 0;
                const cost = p.costEur?.toNumber() ?? null;
                const latent = p.latentEur?.toNumber() ?? null;
                return (
                  <ListRow
                    key={p.instrument.id}
                    href={`/patrimonio/${p.instrument.id}`}
                    lead={<Monogram text={p.instrument.ticker ?? shortName(p.instrument).replace(/^(iShares|Vanguard)\s+/i, "")} />}
                    title={shortName(p.instrument)}
                    meta={`${PROFILE[p.instrument.analyzer_profile] ?? ""} · ${total > 0 ? pct(value / total) : "—"}`}
                    value={eur(value)}
                    sub={latent !== null && cost ? <Delta value={latent}>{pctSigned(latent / cost)}</Delta> : <span className="text-muted-foreground">—</span>}
                  />
                );
              })}
            </List>
          )}
          <p className="text-muted-foreground text-xs">Variación sobre el coste de los lotes abiertos. Orientativo: no ejecuta órdenes.</p>
        </Section>
      </div>
    </>
  );
}
