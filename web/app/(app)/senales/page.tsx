import Form from "next/form";
import Link from "next/link";
import { SignalCard } from "@/components/signal-card";
import { SubmitButton } from "@/components/submit-button";
import { Section, Table, Td, TickerLink, inputCls } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { date, daysBefore, num, pct, usd } from "@/lib/format";
import { signalState } from "@/lib/signals";
import { EXIT_LABEL, REGIME_LABEL, type RegimeState } from "@/lib/strategy";

const STATUSES = ["pendiente", "abierta", "cerrada", "caducada", "invalidada"] as const;

export default async function SignalsPage({ searchParams }: PageProps<"/senales">) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const f = { version: one("version"), status: one("estado"), sector: one("sector"), regime: one("regimen"), kind: one("tipo") };
  const full = one("vista") === "completa";

  const all = await data.signals({});
  const [evs, outs] = await Promise.all([data.events(all.map((s) => s.id)), data.outcomes(all.map((s) => s.id))]);
  const rows = all.map((s) => {
    const st = signalState(s.stop0, evs.filter((e) => e.signal_id === s.id));
    const o = outs.filter((x) => x.signal_id === s.id).sort((a, b) => b.horizon - a.horizon)[0];
    return { s, st, o };
  });
  const shown = rows.filter(
    ({ s, st }) =>
      (!f.version || s.strategy_version === f.version) &&
      (!f.status || st.status === f.status) &&
      (!f.sector || s.sector === f.sector) &&
      (!f.regime || s.regime_state === f.regime) &&
      (!f.kind || (f.kind === "operable" ? s.blocked_by === null : s.blocked_by !== null)),
  );
  const live = rows.filter(({ s, st }) => s.blocked_by === null && (st.status === "pendiente" || st.status === "abierta"));
  const since = daysBefore(live.map((r) => r.s.as_of).sort()[0] ?? "2000-01-01", 95);
  const [names, closes] = live.length
    ? await Promise.all([data.tickers(live.map((r) => r.s.symbol)), data.closes(live.map((r) => r.s.symbol), since)])
    : [[], {} as Record<string, { date: string; close: number }[]>];
  const nameOf = new Map(names.map((t) => [t.symbol, t.name]));
  const keep = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
  if (!full) keep.set("vista", "completa");
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  const versions = uniq(all.map((s) => s.strategy_version));
  const sectors = uniq(all.map((s) => s.sector));
  const sel = (name: string, value: string, opts: [string, string][]) => (
    <select name={name} defaultValue={value} className={inputCls}>
      <option value="">Todos</option>
      {opts.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Señales</h1>

      {live.length > 0 && (
        <Section title="En curso">
          <div className="flex flex-col gap-4">
            {live.map(({ s, st }) => (
              <SignalCard
                key={s.id}
                s={s}
                name={nameOf.get(s.symbol)}
                closes={(closes[s.symbol] ?? []).slice(-60).map((c) => c.close)}
                status={st.status === "abierta" ? `Abierta · stop ${usd(st.stop)}` : `Pendiente hasta el ${date(s.valid_until)}`}
              />
            ))}
          </div>
        </Section>
      )}

      <Form action="/senales" className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">Versión {sel("version", f.version, versions.map((v) => [v, v]))}</label>
        <label className="flex flex-col gap-1">Estado {sel("estado", f.status, STATUSES.map((v) => [v, v]))}</label>
        <label className="flex flex-col gap-1">Sector {sel("sector", f.sector, sectors.map((v) => [v, v]))}</label>
        <label className="flex flex-col gap-1">
          Régimen {sel("regimen", f.regime, (Object.keys(REGIME_LABEL) as RegimeState[]).map((v) => [v, REGIME_LABEL[v]]))}
        </label>
        <label className="flex flex-col gap-1">Tipo {sel("tipo", f.kind, [["operable", "operables"], ["sombra", "sombras"]])}</label>
        {full && <input type="hidden" name="vista" value="completa" />}
        <SubmitButton pending="Filtrando" className="h-10 rounded-full border px-4 disabled:opacity-60">
          Filtrar
        </SubmitButton>
      </Form>

      <Section title={`Registro: ${shown.length} de ${all.length}`} aside={<Link href={`/senales?${keep.toString()}`}>{full ? "Vista resumida" : "Todas las columnas"}</Link>}>
        <Table
          head={
            full
              ? ["Semana", "Ticker", "Sector", "Régimen", "Tipo", "Puntuación", "Activación", "Stop", "Estado", "Entrada", "Salida", "Resultado (R)", "Horizonte", "Rent. USD", "vs SPY", "MFE (R)", "MAE (R)"]
              : ["Semana", "Ticker", "Tipo", "Estado", "Entrada", "Salida", "Resultado (R)", "vs SPY"]
          }
          empty="Sin señales con estos filtros."
        >
          {shown.map(({ s, st, o }) => {
            const r = st.fillPrice !== null && st.exitPrice !== null && s.r_usd > 0 ? (st.exitPrice - st.fillPrice) / s.r_usd : null;
            const vs = o && o.ret_usd !== null && o.spy_ret_usd !== null ? o.ret_usd - o.spy_ret_usd : null;
            return (
              <tr key={s.id}>
                <Td>{date(s.as_of)}</Td>
                <Td><TickerLink symbol={s.symbol} /></Td>
                {full && <Td>{s.sector ?? "—"}</Td>}
                {full && <Td>{s.regime_state}</Td>}
                <Td>{s.blocked_by ? `sombra (${s.blocked_by})` : "operable"}</Td>
                {full && <Td>{num(s.score, 3)}</Td>}
                {full && <Td>{usd(s.trigger_price)}</Td>}
                {full && <Td>{usd(st.stop)}</Td>}
                <Td>{st.status}{st.exitRule ? `: ${EXIT_LABEL[st.exitRule] ?? st.exitRule}` : ""}</Td>
                <Td>{usd(st.fillPrice)}</Td>
                <Td>{usd(st.exitPrice)}</Td>
                <Td className={r === null ? "" : r >= 0 ? "text-gain" : "text-loss"}>{num(r, 2)}</Td>
                {full && <Td>{o ? `${o.horizon} s.` : "—"}</Td>}
                {full && <Td>{pct(o?.ret_usd ?? null)}</Td>}
                <Td>{pct(vs)}</Td>
                {full && <Td>{num(o?.mfe_r ?? null, 2)}</Td>}
                {full && <Td>{num(o?.mae_r ?? null, 2)}</Td>}
              </tr>
            );
          })}
        </Table>
        <p className="text-muted-foreground text-xs">
          Resultado (R) usa la salida completa; con X4 se vendió antes la mitad. Rentabilidades y MFE/MAE: el horizonte más largo ya calculado (21/63/126/252 sesiones, serie TR). Las sombras se registran para medir el coste de cada filtro.
        </p>
      </Section>
    </>
  );
}
