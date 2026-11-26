import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { SubmitButton } from "@/components/submit-button";
import { Section, Stat, inputCls } from "@/components/ui-bits";
import { EmptyState } from "@/components/ui/data";
import * as data from "@/lib/data";
import { date, num, pct } from "@/lib/format";
import { dispositionEffect, dueReviews, hitRate, nextReview, OUTCOME_LABEL, OUTCOMES, type JournalEntry, type JournalReview } from "@/lib/journal";
import * as wealth from "@/lib/wealth/data";
import { saleDays } from "@/lib/wealth/disposition";
import { deleteEntry, saveEntry, saveReview } from "./actions";

const ACTION_LABEL = { compra: "Compra", venta: "Venta", mantener: "Mantener", otra: "Otra" } as const;

function ReviewForm({ entry, months }: { entry: JournalEntry; months: number }) {
  return (
    <form action={saveReview} className="flex flex-wrap items-end gap-2 text-sm">
      <input type="hidden" name="journal_id" value={entry.id} />
      <input type="hidden" name="due_months" value={months} />
      <label className="flex flex-col gap-1">
        Resultado
        <select name="outcome" defaultValue="pronto" className={inputCls}>
          {OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {OUTCOME_LABEL[o]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Precio hoy
        <input name="price" type="number" step="any" min="0" className={`${inputCls} w-28`} />
      </label>
      <label className="flex min-w-48 flex-1 flex-col gap-1">
        Qué has aprendido
        <input name="note" className={inputCls} />
      </label>
      <SubmitButton pending="Guardando" className="h-10 rounded-lg border px-3 disabled:opacity-60">
        Guardar revisión
      </SubmitButton>
    </form>
  );
}

function Reviews({ entry, reviews }: { entry: JournalEntry; reviews: JournalReview[] }) {
  const mine = reviews.filter((r) => r.journal_id === entry.id).sort((a, b) => a.due_months - b.due_months);
  const next = nextReview(entry, reviews);
  return (
    <div className="text-muted-foreground flex flex-col gap-0.5 text-xs">
      {mine.map((r) => (
        <span key={r.due_months}>
          {r.due_months} meses: {OUTCOME_LABEL[r.outcome]}
          {r.note ? ` · ${r.note}` : ""}
        </span>
      ))}
      {next && <span>Próxima revisión: {date(next.due)} ({next.months} meses)</span>}
    </div>
  );
}

export default async function JournalPage() {
  const [entries, reviews, instruments, txs, links, prices] = await Promise.all([
    data.journal(),
    data.journalReviews(),
    wealth.instruments(),
    wealth.transactions(),
    wealth.transferLinks(),
    wealth.allPrices(),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const due = dueReviews(entries, reviews, today);
  const hits = hitRate(reviews);
  const disp = dispositionEffect(saleDays(txs, instruments, links, prices));
  const held = instruments.filter((i) => i.kind !== "efectivo" && i.price_symbol !== "ECB:EURUSD").sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Diario de decisiones</h1>
      <p className="text-muted-foreground max-w-2xl text-sm">
        Apunta por qué compras o vendes y qué te haría cambiar de opinión. A los 3, 6 y 12 meses toca revisarlo: así se aprende de las decisiones y no solo de los resultados.
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Decisiones" value={entries.length} />
        <Stat label="Revisiones pendientes" value={due.length} />
        <Stat label="Acierto" value={pct(hits.rate)} hint={`${hits.judged} con veredicto`} />
        <Stat label="Efecto disposición" value={disp.effect === null ? "—" : `${num(disp.effect * 100, 0)} pp`} hint={disp.days ? `${disp.days} días con ventas` : "sin ventas todavía"} />
      </div>

      <Section title="Toca revisar">
        {due.length === 0 ? (
          <p className="text-muted-foreground text-sm">No hay revisiones pendientes.</p>
        ) : (
          due.map(({ entry, months, due: d }) => (
            <div key={`${entry.id}:${months}`} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="text-sm">
                <b>{entry.symbol}</b> · {ACTION_LABEL[entry.action].toLowerCase()} del {date(entry.decided_at)} · revisión a {months} meses (desde el {date(d)})
              </div>
              {entry.thesis && <p className="text-sm">Por qué: {entry.thesis}</p>}
              {entry.sell_if && <p className="text-sm">Qué te haría vender: {entry.sell_if}</p>}
              <ReviewForm entry={entry} months={months} />
            </div>
          ))
        )}
      </Section>

      <Section title="Nueva decisión">
        <form action={saveEntry} className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <label className="flex flex-col gap-1">
            Fecha
            <input name="decided_at" type="date" required defaultValue={today} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Acción
            <select name="action" defaultValue="compra" className={inputCls}>
              {Object.entries(ACTION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Ámbito
            <select name="scope" defaultValue="patrimonio" className={inputCls}>
              <option value="patrimonio">Patrimonio</option>
              <option value="radar">Radar</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Activo
            <input name="symbol" required list="activos" placeholder="NVDA, Bitcoin…" className={inputCls} />
            <datalist id="activos">
              {held.map((i) => (
                <option key={i.id} value={i.ticker ?? i.name} />
              ))}
            </datalist>
          </label>
          <label className="flex flex-col gap-1">
            Precio
            <input name="price" type="number" step="any" min="0" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Divisa
            <select name="currency" defaultValue="EUR" className={inputCls}>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Horizonte (meses)
            <input name="horizon_months" type="number" min="1" max="360" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Confianza (1–5)
            <input name="confidence" type="number" min="1" max="5" className={inputCls} />
          </label>
          <label className="col-span-2 flex flex-col gap-1">
            Por qué
            <textarea name="thesis" rows={3} className={`${inputCls} h-auto py-2`} placeholder="qué esperas que pase y por qué" />
          </label>
          <label className="col-span-2 flex flex-col gap-1">
            Qué te haría vender (o cambiar de opinión)
            <textarea name="sell_if" rows={3} className={`${inputCls} h-auto py-2`} />
          </label>
          <SubmitButton pending="Guardando" className="bg-foreground text-background col-span-2 h-10 rounded-lg md:col-span-1 disabled:opacity-60">
            Guardar
          </SubmitButton>
        </form>
        <p className="text-muted-foreground text-xs">Las compras del radar que registras en Cartera con un «por qué» también aparecen aquí.</p>
      </Section>

      <Section title="Decisiones">
        {entries.length === 0 ? (
          <EmptyState title="Aún no hay decisiones">Escribe la próxima compra o venta antes de hacerla: en 3 meses te tocará revisarla.</EmptyState>
        ) : (
          <div className="flex flex-col divide-y">
            {entries.map((e) => (
              <div key={e.id} className="flex flex-col gap-1 py-3">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>
                    <b>{e.symbol}</b> · {ACTION_LABEL[e.action]} · {date(e.decided_at)}
                    {e.price !== null ? ` · ${num(e.price)} ${e.currency ?? ""}` : ""}
                    <span className="text-muted-foreground">
                      {" "}
                      · {e.scope === "radar" ? "radar" : "patrimonio"}
                      {e.horizon_months ? ` · ${e.horizon_months} meses` : ""}
                      {e.confidence ? ` · confianza ${e.confidence}/5` : ""}
                    </span>
                  </span>
                  <form action={deleteEntry}>
                    <input type="hidden" name="journal_id" value={e.id} />
                    <ConfirmSubmitButton confirm="¿Borrar todo?" className="text-muted-foreground text-xs hover:text-loss disabled:opacity-60" title="Borrar la decisión y sus revisiones">
                      Borrar
                    </ConfirmSubmitButton>
                  </form>
                </div>
                {e.thesis && <p className="text-sm">Por qué: {e.thesis}</p>}
                {e.sell_if && <p className="text-sm">Qué te haría vender: {e.sell_if}</p>}
                <Reviews entry={e} reviews={reviews} />
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Efecto disposición">
        {disp.effect === null ? (
          <p className="text-muted-foreground text-sm">Aparece cuando haya ventas en Patrimonio: compara las ganancias que realizas con las que dejas correr, y lo mismo con las pérdidas.</p>
        ) : (
          <p className="text-sm">
            Realizas el {pct(disp.pgr)} de las ganancias que tienes a mano y el {pct(disp.plr)} de las pérdidas.{" "}
            {disp.effect > 0.05
              ? "Vendes antes lo que gana que lo que pierde: es el sesgo más común, y suele costar rentabilidad (y, en España, impuestos antes de tiempo)."
              : disp.effect < -0.05
                ? "Cortas antes las pérdidas que las ganancias."
                : "No hay un sesgo claro."}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          Método de Odean (1998): en cada día con ventas, cada activo vendido cuenta como ganancia o pérdida realizada, y cada uno que mantienes, como ganancia o pérdida latente a ese precio. Efecto = proporción de ganancias realizadas − proporción de pérdidas realizadas. Con pocas ventas es orientativo.
        </p>
      </Section>
    </>
  );
}
