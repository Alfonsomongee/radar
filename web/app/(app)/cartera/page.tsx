import Form from "next/form";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { SubmitButton } from "@/components/submit-button";
import { Pass, Section, Stat, Table, Td, TickerLink, inputCls } from "@/components/ui-bits";
import * as data from "@/lib/data";
import { date, eur, num, pct, usd } from "@/lib/format";
import { summarize } from "@/lib/portfolio";
import { withoutThesis } from "@/lib/theses";
import { type Holding, size } from "@/lib/sizing";
import { isRegimeState, REGIME_LABEL } from "@/lib/strategy";
import { addFill, deleteFill, saveThesis, updateStop } from "./actions";

export default async function PortfolioPage({ searchParams }: PageProps<"/cartera">) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const [cfg, fx, all, recent] = await Promise.all([data.settings(), data.latestEurusd(), data.positions(), data.signals({})]);
  const open = all.filter((p) => p.status === "open");
  const [fl, theses] = await Promise.all([data.fills(all.map((p) => p.id)), data.theses(open.map((p) => p.id))]);
  const missing = withoutThesis(open, theses);
  const symbols = [...new Set(open.map((p) => p.symbol))];
  const [closes, tks] = await Promise.all([data.lastCloses(symbols), data.tickers(symbols)]);
  const sectorOf = Object.fromEntries(tks.map((t) => [t.symbol, t.gics_sector ?? ""]));
  const book = all.map((p) => ({ p, s: summarize(fl.filter((f) => f.position_id === p.id)), f: fl.filter((f) => f.position_id === p.id) }));

  const eurusd = Number(one("eurusd")) || fx?.eurusd || 0;
  const capitalSetting = typeof cfg.capital_eur === "number" ? cfg.capital_eur : Number(cfg.capital_eur) || 0;
  const capital = Number(one("capital")) || capitalSetting;
  const rodaje = typeof cfg.rodaje_until === "string" ? cfg.rodaje_until : null;
  const today = new Date().toISOString().slice(0, 10);
  const burnIn = rodaje !== null && today <= rodaje;

  const lastWeek = recent[0]?.as_of;
  const candidates = recent.filter((s) => s.as_of === lastWeek && s.blocked_by === null);
  const sig = recent.find((s) => s.id === one("senal")) ?? candidates[0];
  const holdings: Holding[] = book
    .filter(({ p, s }) => p.status === "open" && s.shares > 0)
    .map(({ p, s }) => ({
      symbol: p.symbol,
      sector: sectorOf[p.symbol] ?? "",
      shares: s.shares,
      price: closes[p.symbol]?.close ?? s.avgPriceUsd ?? 0,
      stop: p.stop_current ?? 0,
    }));
  const calc =
    sig && capital > 0 && eurusd > 0 && isRegimeState(sig.regime_state)
      ? size({
          regime: sig.regime_state,
          burnIn,
          capitalEur: capital,
          eurusd,
          trigger: sig.trigger_price,
          stop0: sig.stop0,
          sector: sig.sector ?? "",
          holdings,
          newThisWeek: all.filter((p) => p.opened_at > sig.as_of).length,
        })
      : null;
  const investedEur = holdings.reduce((a, h) => a + (h.shares * h.price) / (eurusd || 1), 0);

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Cartera</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Capital del satélite" value={capitalSetting ? eur(capitalSetting) : "sin definir"} hint="en Ajustes" />
        <Stat label="Invertido (a mercado)" value={eur(investedEur)} hint={capital ? pct(investedEur / capital) : undefined} />
        <Stat label="EURUSD" value={num(fx?.eurusd ?? null, 4)} hint={fx ? date(fx.date) : undefined} />
        <Stat label="Rodaje" value={burnIn ? `hasta ${date(rodaje)}` : "no"} hint="riesgo máx. 0,5 % (M2)" />
      </div>

      <Section title="Calculadora de tamaño (STRATEGY §7)">
        <Form action="/cartera" className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">
            Señal
            <select name="senal" defaultValue={sig?.id ?? ""} className={inputCls}>
              {recent.filter((s) => s.blocked_by === null).slice(0, 60).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.symbol} · {date(s.as_of)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Capital (€)
            <input name="capital" type="number" step="any" min="0" defaultValue={capital || ""} className={`${inputCls} w-32`} />
          </label>
          <label className="flex flex-col gap-1">
            EURUSD
            <input name="eurusd" type="number" step="any" min="0" defaultValue={eurusd || ""} className={`${inputCls} w-28`} />
          </label>
          <SubmitButton pending="Calculando" className="h-9 rounded-md border px-3 disabled:opacity-60">
            Calcular
          </SubmitButton>
        </Form>
        {!sig && <p className="text-muted-foreground text-sm">No hay señales operables registradas.</p>}
        {sig && !calc && <p className="text-muted-foreground text-sm">Indica el capital y el EURUSD.</p>}
        {sig && calc && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <Stat label="Acciones" value={calc.shares} hint={calc.limitedBy === "risk" ? "limita el riesgo" : calc.limitedBy === "weight" ? "limita el peso objetivo" : undefined} />
              <Stat label="Nominal" value={usd(calc.notionalUsd, 0)} hint={eur(calc.notionalEur)} />
              <Stat label="Riesgo" value={eur(calc.riskEur)} hint={pct(calc.riskEur / capital, 2)} />
              <Stat label="Riesgo permitido" value={pct(calc.risk, 2)} hint={`${isRegimeState(sig.regime_state) ? REGIME_LABEL[sig.regime_state] : sig.regime_state}${burnIn ? ", rodaje" : ""}`} />
              <Stat label="Peso objetivo" value={pct(calc.weight, 2)} />
              <Stat label="R por acción" value={usd(calc.rUsd)} />
            </div>
            <p className="text-sm">
              Orden: stop-limit de compra de <b>{calc.shares}</b> {sig.symbol}, activación <b>{usd(sig.trigger_price)}</b>, límite <b>{usd(sig.limit_price)}</b>, válida hasta el {date(sig.valid_until)}. Tras la ejecución, stop GTC a <b>{usd(sig.stop0)}</b> (K4).
            </p>
            <Table head={["Regla", "Cumple", "Detalle"]}>
              {calc.checks.map((c) => (
                <tr key={c.rule}>
                  <Td>{c.rule}</Td>
                  <Td><Pass ok={c.passed} /></Td>
                  <Td>{c.text}</Td>
                </tr>
              ))}
              <tr>
                <Td>M8 / M10</Td>
                <Td><Pass ok={sig.blocked_by === null} /></Td>
                <Td>los aplica el pipeline semanal con la cartera modelo{sig.blocked_by ? `: bloqueada por ${sig.blocked_by}` : ""}</Td>
              </tr>
            </Table>
          </div>
        )}
      </Section>

      <Section title="Posiciones">
        <Table head={["Ticker", "Estado", "Apertura", "Acciones", "Precio medio", "Último cierre", "Stop", "Resultado realizado", "Ejecuciones", ""]} empty="Sin posiciones registradas.">
          {book.map(({ p, s, f }) => (
            <tr key={p.id} className="align-top">
              <Td><TickerLink symbol={p.symbol} /></Td>
              <Td>{p.status === "open" ? "abierta" : "cerrada"}</Td>
              <Td>{date(p.opened_at)}</Td>
              <Td>{num(s.shares, 0)}</Td>
              <Td>{usd(s.avgPriceUsd)}</Td>
              <Td>{usd(closes[p.symbol]?.close ?? null)}</Td>
              <Td>
                {p.status === "open" ? (
                  <form action={updateStop} className="flex gap-1">
                    <input type="hidden" name="position_id" value={p.id} />
                    <input name="stop" type="number" step="any" min="0" defaultValue={p.stop_current ?? ""} className={`${inputCls} w-24`} />
                    <SubmitButton pending="Guardando" className="rounded border px-2 text-xs disabled:opacity-60">
                      Guardar
                    </SubmitButton>
                  </form>
                ) : (
                  usd(p.stop_current)
                )}
              </Td>
              <Td>{eur(s.realizedEur)}</Td>
              <Td className="text-xs">
                {f.map((x) => (
                  <form key={x.id} action={deleteFill} className="flex items-center gap-1">
                    <input type="hidden" name="fill_id" value={x.id} />
                    <input type="hidden" name="position_id" value={p.id} />
                    {date(x.ts)} {x.side === "buy" ? "compra" : "venta"} {num(x.qty, 0)} × {num(x.price)} $
                    <ConfirmSubmitButton confirm="¿Borrar?" className="text-loss disabled:opacity-60" title="Borrar ejecución">
                      ✕
                    </ConfirmSubmitButton>
                  </form>
                ))}
              </Td>
              <Td />
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Tesis e invalidadores (posiciones abiertas)">
        {open.length === 0 && <p className="text-muted-foreground text-sm">Sin posiciones abiertas.</p>}
        {missing.length > 0 && (
          <p className="rounded-md border border-warn p-3 text-sm">
            Sin tesis: {missing.map((p) => p.symbol).join(", ")}. Escribe por qué entraste y qué la invalidaría; el aviso diario de Telegram te recuerda los invalidadores cuando hay resultados en ≤ 3 sesiones.
          </p>
        )}
        {open.map((p) => {
          const t = theses.find((x) => x.position_id === p.id);
          return (
            <form key={p.id} action={saveThesis} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
              <input type="hidden" name="position_id" value={p.id} />
              <div className="font-medium">
                <TickerLink symbol={p.symbol} /> <span className="text-muted-foreground text-xs">{t ? `actualizada ${date(t.updated_at)}` : "sin escribir"}</span>
              </div>
              <label className="flex flex-col gap-1">
                Tesis
                <textarea name="thesis" rows={2} defaultValue={t?.thesis ?? ""} className={`${inputCls} h-auto py-2`} />
              </label>
              <label className="flex flex-col gap-1">
                Invalidadores (uno por línea)
                <textarea name="invalidators" rows={2} defaultValue={(t?.invalidators ?? []).join("\n")} className={`${inputCls} h-auto py-2`} />
              </label>
              <SubmitButton pending="Guardando" className="self-start rounded border px-3 py-1 disabled:opacity-60">
                Guardar
              </SubmitButton>
            </form>
          );
        })}
      </Section>

      <Section title="Alta de ejecución">
        <div id="alta" className="-mt-3" />
        {sig && one("senal") && (
          <p className="text-sm">
            Rellenado con la señal de <b>{sig.symbol}</b> del {date(sig.as_of)}: revisa el precio real de ejecución y la comisión, y pulsa Registrar.
          </p>
        )}
        <form action={addFill} className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <label className="flex flex-col gap-1">
            Posición
            <select name="position_id" defaultValue="" className={inputCls}>
              <option value="">Nueva posición</option>
              {open.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.symbol} ({date(p.opened_at)})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Ticker (nueva)
            <input name="symbol" defaultValue={sig?.symbol ?? ""} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Señal (nueva)
            <select name="signal_id" defaultValue={sig?.id ?? ""} className={inputCls}>
              <option value="">Ninguna (discrecional, O4)</option>
              {recent.filter((s) => s.blocked_by === null).slice(0, 60).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.symbol} · {date(s.as_of)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Stop inicial (nueva)
            <input name="stop" type="number" step="any" min="0" defaultValue={sig?.stop0 ?? ""} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Lado
            <select name="side" defaultValue="buy" className={inputCls}>
              <option value="buy">Compra</option>
              <option value="sell">Venta</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Fecha
            <input name="date" type="date" required defaultValue={today} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Acciones
            <input name="qty" type="number" step="any" min="0" required defaultValue={one("senal") && calc ? calc.shares : ""} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Precio (USD)
            <input name="price" type="number" step="any" min="0" required defaultValue={one("senal") && sig ? sig.trigger_price : ""} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Comisiones (USD)
            <input name="fees" type="number" step="any" min="0" defaultValue="0" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            EURUSD
            <input name="eurusd" type="number" step="any" min="0" required defaultValue={fx?.eurusd ?? ""} className={inputCls} />
          </label>
          <label className="col-span-2 flex flex-col gap-1">
            Notas
            <input name="notes" className={inputCls} />
          </label>
          <fieldset className="col-span-2 grid grid-cols-1 gap-2 rounded-lg border p-3 md:col-span-4 md:grid-cols-[2fr_2fr_1fr]">
            <legend className="text-muted-foreground px-1 text-xs">Diario de decisiones (opcional): se revisa a los 3, 6 y 12 meses</legend>
            <label className="flex flex-col gap-1">
              Por qué
              <textarea name="j_thesis" rows={2} className={`${inputCls} h-auto py-2`} placeholder="qué esperas que pase" />
            </label>
            <label className="flex flex-col gap-1">
              Qué te haría vender
              <textarea name="j_sell_if" rows={2} className={`${inputCls} h-auto py-2`} placeholder="además del stop" />
            </label>
            <label className="flex flex-col gap-1">
              Horizonte (meses)
              <input name="j_horizon" type="number" min="1" max="360" className={inputCls} />
            </label>
          </fieldset>
          <SubmitButton pending="Registrando" className="bg-foreground text-background col-span-2 h-9 rounded-md md:col-span-1 md:self-end disabled:opacity-60">
            Registrar
          </SubmitButton>
        </form>
      </Section>
    </>
  );
}
