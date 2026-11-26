import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { Section, inputCls } from "@/components/ui-bits";
import * as wealth from "@/lib/wealth/data";
import { D } from "@/lib/wealth/money";
import { TX_LABEL } from "@/lib/wealth/types";
import { deleteMovement, updateMovement } from "./actions";

const UUID = /^[0-9a-f-]{36}$/i;
const abs = (x: string | null) => (x === null ? "" : D(x).abs().toFixed());
const BAD = /no se pudo|no se puede|falta|no has|debe|no es|motivo|marca|no encuentro|no válid/i;

/** Correct or delete one movement. Every change needs a reason and is kept in pf_audit_log. */
export default async function MovementPage({ params, searchParams }: PageProps<"/patrimonio/movimiento/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  if (!UUID.test(id)) notFound();
  const [txs, instruments, accounts] = await Promise.all([wealth.transactions(), wealth.instruments(), wealth.accounts()]);
  const tx = txs.find((t) => t.id === id);
  if (!tx) notFound();
  const ins = instruments.find((i) => i.id === tx.instrument_id);
  const counter = instruments.find((i) => i.id === tx.counter_instrument_id);
  const acc = accounts.find((a) => a.id === tx.account_id);
  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">
        {TX_LABEL[tx.type]} · {ins?.ticker ?? ins?.name ?? "?"}{" "}
        <span className="text-muted-foreground text-sm font-normal">
          {acc?.name} · {tx.occurred_at.slice(0, 10)}
        </span>
      </h1>
      <p className="text-muted-foreground text-sm">
        Cada cambio exige un motivo y queda en el registro de auditoría con la fila anterior y la nueva. Después, pulsa «Recalcular histórico» en{" "}
        <Link href="/patrimonio" className="underline">
          /patrimonio
        </Link>
        .
        {ins && (
          <>
            {" "}
            Volver a{" "}
            <Link href={`/patrimonio/${ins.id}`} className="underline">
              {ins.ticker ?? ins.name}
            </Link>
            .
          </>
        )}
      </p>
      {msg && (
        <p role="status" className={`rounded-md border p-3 text-sm ${BAD.test(msg) ? "border-warn text-warn" : "border-gain text-gain"}`}>
          {msg}
        </p>
      )}

      <Section title="Corregir">
        <form action={updateMovement} className="grid max-w-2xl grid-cols-2 gap-3 text-sm md:grid-cols-3">
          <input type="hidden" name="id" value={tx.id} />
          <label className="flex flex-col gap-1">
            Fecha
            <input name="date" type="date" required defaultValue={tx.occurred_at.slice(0, 10)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Cantidad ({ins?.ticker ?? "unidades"})
            <input name="quantity" inputMode="decimal" required defaultValue={abs(tx.quantity)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            Precio {tx.price_ccy ? `(${tx.price_ccy})` : ""}
            <input name="price" inputMode="decimal" defaultValue={tx.price ?? ""} className={inputCls} />
          </label>
          {tx.counter_quantity !== null ? (
            <label className="flex flex-col gap-1">
              Contrapartida ({counter?.ticker ?? counter?.name ?? "?"})
              <input name="counter" inputMode="decimal" required defaultValue={abs(tx.counter_quantity)} className={inputCls} />
            </label>
          ) : (
            <input type="hidden" name="counter" value="" />
          )}
          <label className="flex flex-col gap-1">
            Comisión
            <input name="fee" inputMode="decimal" defaultValue={D(tx.fee).toFixed()} className={inputCls} />
          </label>
          <label className="col-span-full flex flex-col gap-1">
            Notas
            <input name="notes" defaultValue={tx.notes ?? ""} className={inputCls} />
          </label>
          <label className="col-span-full flex flex-col gap-1">
            Motivo de la corrección (obligatorio)
            <input name="reason" required minLength={5} className={inputCls} />
          </label>
          <div className="col-span-full">
            <SubmitButton pending="Guardando">Guardar corrección</SubmitButton>
          </div>
        </form>
      </Section>

      <Section title="Borrar">
        <form action={deleteMovement} className="flex max-w-2xl flex-col gap-3 text-sm">
          <input type="hidden" name="id" value={tx.id} />
          <input type="hidden" name="instrument_id" value={tx.instrument_id} />
          <label className="flex flex-col gap-1">
            Motivo del borrado (obligatorio)
            <input name="reason" required minLength={5} className={inputCls} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="confirm" /> Entiendo que el movimiento desaparece del libro (queda copia en el registro de auditoría)
          </label>
          <div>
            <SubmitButton pending="Borrando" className="h-9 rounded-md border border-loss px-3 text-sm text-loss disabled:opacity-60">
              Borrar movimiento
            </SubmitButton>
          </div>
        </form>
      </Section>
    </>
  );
}
