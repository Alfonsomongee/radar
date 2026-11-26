import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { inputCls } from "@/components/ui-bits";
import * as wealth from "@/lib/wealth/data";
import { isAuxiliary, searchOptions } from "@/lib/wealth/instrument-search";
import { MOVEMENT_KINDS, MOVEMENT_LABEL, type MovementKind } from "@/lib/wealth/movements";
import { addMovement } from "../actions";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`flex flex-col gap-1 text-sm ${wide ? "col-span-2" : ""}`}>
      {label}
      {children}
    </label>
  );
}

export default async function NewMovementPage({ searchParams }: PageProps<"/patrimonio/nuevo">) {
  const sp = await searchParams;
  const kind = (MOVEMENT_KINDS as readonly string[]).includes(String(sp.tipo)) ? (sp.tipo as MovementKind) : "compra";
  const error = typeof sp.error === "string" ? sp.error : "";
  const [accounts, instruments, universe] = await Promise.all([wealth.accounts(), wealth.instruments(), kind === "compra" ? wealth.universe() : Promise.resolve([])]);
  const today = new Date().toISOString().slice(0, 10);
  const funds = instruments.filter((i) => i.kind === "fondo");
  const tradables = instruments.filter((i) => i.kind !== "efectivo");
  const crypto = instruments.filter((i) => i.kind === "cripto");
  const acct = (name: string, label = "Cuenta") => (
    <Field label={label}>
      <select name={name} required className={inputCls}>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.entity} · {a.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const insSel = (name: string, list: typeof instruments, label = "Activo") => (
    <Field label={label}>
      <select name={name} required className={inputCls}>
        {list.map((i) => (
          <option key={i.id} value={i.id}>
            {i.ticker ?? i.name}
            {i.isin ? ` (${i.isin})` : ""}
          </option>
        ))}
      </select>
    </Field>
  );
  const num = (name: string, label: string, required = true) => (
    <Field label={label}>
      <input name={name} inputMode="decimal" required={required} autoComplete="off" className={inputCls} />
    </Field>
  );

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Nuevo movimiento</h1>
      <div className="flex flex-wrap gap-1 text-sm">
        {MOVEMENT_KINDS.map((k) => (
          <Link key={k} href={`/patrimonio/nuevo?tipo=${k}`} className={`rounded-md border px-2 py-1 ${k === kind ? "bg-foreground text-background" : "hover:bg-muted"}`}>
            {MOVEMENT_LABEL[k]}
          </Link>
        ))}
      </div>
      {error && <p className="rounded-md border border-loss p-3 text-sm text-loss">{error}</p>}
      <form action={addMovement} className="grid max-w-2xl grid-cols-2 gap-3">
        <input type="hidden" name="kind" value={kind} />
        <Field label="Fecha">
          <input name="date" type="date" required max={today} defaultValue={today} className={inputCls} />
        </Field>
        {acct("account_id")}
        {kind === "nomina" && num("amount", "Importe (EUR)")}
        {kind === "aportacion_fondo" && (
          <>
            {insSel("instrument_id", funds, "Fondo")}
            {num("amount", "Importe aportado (EUR)")}
            {num("units", "Participaciones recibidas")}
          </>
        )}
        {kind === "compra" && (
          <>
            <Field label="Activo (busca por nombre o ticker)" wide>
              <input name="instrument_query" list="instrument-options" required autoComplete="off" placeholder="p. ej. NVDA, Apple, IE000…" className={inputCls} />
              <datalist id="instrument-options">
                {searchOptions(instruments, universe).map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
              <span className="text-muted-foreground text-xs">Tu catálogo y las {universe.length} acciones del S&amp;P 500. Un valor nuevo se da de alta solo, en USD y con cotización de Alpaca.</span>
            </Field>
            {num("quantity", "Cantidad")}
            {num("total", "Importe (EUR, sin comisión)")}
            {num("fee", "Comisión (EUR)", false)}
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" name="fund_cash" defaultChecked />
              Es dinero nuevo: registrar también la aportación de efectivo que la paga (el efectivo queda en 0)
            </label>
          </>
        )}
        {kind === "venta" && (
          <>
            {insSel("instrument_id", tradables)}
            {num("quantity", "Cantidad")}
            {num("total", "Importe (EUR, sin comisión)")}
            {num("fee", "Comisión (EUR)", false)}
          </>
        )}
        {kind === "traspaso_fondos" && (
          <>
            {insSel("from_instrument_id", funds, "Fondo de origen")}
            {insSel("to_instrument_id", funds, "Fondo de destino")}
            {num("units_out", "Participaciones que salen")}
            {num("units_in", "Participaciones que entran")}
            <p className="text-muted-foreground col-span-2 text-xs">El destino hereda coste y fechas de adquisición (no tributa). Si aún no sabes el destino, no lo registres: se verá como incidencia.</p>
          </>
        )}
        {kind === "envio_cripto" && (
          <>
            {acct("to_account_id", "Cuenta de destino")}
            {insSel("instrument_id", crypto, "Criptoactivo")}
            {num("quantity", "Cantidad enviada")}
            {num("quantity_received", "Cantidad recibida")}
            <Field label="TxID (opcional)" wide>
              <input name="txid" className={inputCls} />
            </Field>
            <p className="text-muted-foreground col-span-2 text-xs">La diferencia entre enviada y recibida es la comisión de red. Un envío entre cuentas propias no tributa.</p>
          </>
        )}
        {kind === "ajuste" && (
          <>
            {insSel("instrument_id", instruments.filter((i) => !isAuxiliary(i)))}
            {num("quantity", "Cantidad (con signo, p. ej. -3 o 3)")}
            {num("value_eur", "Valor en EUR (opcional)", false)}
            <Field label="Motivo (obligatorio)" wide>
              <input name="reason" required className={inputCls} />
            </Field>
          </>
        )}
        {kind === "nomina" && (
          <Field label="Notas (opcional)" wide>
            <input name="notes" className={inputCls} />
          </Field>
        )}
        <label className="col-span-2 flex items-center gap-2 text-sm">
          <input type="checkbox" name="confirm_duplicate" />
          Registrar de todos modos si parece un duplicado
        </label>
        <SubmitButton pending="Registrando" className="bg-foreground text-background col-span-2 h-9 rounded-md disabled:opacity-60">
          Registrar
        </SubmitButton>
      </form>
    </>
  );
}
