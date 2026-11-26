import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { inputCls } from "@/components/ui-bits";
import { pct } from "@/lib/format";
import * as wealth from "@/lib/wealth/data";
import { wealthSummary } from "@/lib/wealth/summary";
import { checkTargets, currentTargets } from "@/lib/wealth/targets";
import { saveTargets } from "../actions";

const BUCKETS: [string, string][] = [["vida", "Vida"], ["medio", "Medio plazo"], ["largo", "Largo plazo"]];
const CLASSES: [string, string][] = [["fondo", "Fondos"], ["etf", "ETF"], ["accion", "Acciones"], ["cripto", "Cripto"], ["efectivo", "Efectivo"]];

export default async function TargetPage({ searchParams }: PageProps<"/patrimonio/objetivo">) {
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : "";
  const [instruments, targets] = await Promise.all([wealth.instruments(), wealth.targets()]);
  const today = new Date().toISOString().slice(0, 10);
  const cur = currentTargets(targets, today);
  const get = (scope: string, id: string) => cur.find((t) => t.scope === scope && t.scope_id === id)?.target_pct ?? "";
  const core = instruments.filter((i) => i.kind === "fondo" && i.analyzer_profile === "nucleo");
  const checks = checkTargets(cur);
  const w = await wealthSummary();
  const totalN = w.total.toNumber();
  const nowPct = (kind: string) => (totalN > 0 ? (w.v.byKind.get(kind)?.toNumber() ?? 0) / totalN : 0);
  const classes = CLASSES.filter(([k]) => nowPct(k) > 0 || get("type", k) !== "");

  return (
    <>
      <div className="flex items-baseline justify-between">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Asignación objetivo</h1>
        <Link href="/patrimonio" className="text-muted-foreground text-sm underline-offset-2 hover:underline">
          ← Patrimonio
        </Link>
      </div>
      <p className="text-muted-foreground text-sm">
        Pesos en % (0–100). Cada grupo (clases, núcleo, horizontes) debe sumar 100 %. Un campo vacío deja el objetivo como está; pon 0 para excluir un fondo. Los cambios entran en vigor hoy y se conserva el
        historial.
      </p>
      {error && <p className="rounded-md border border-loss p-3 text-sm text-loss">{error}</p>}
      {checks.filter((c) => !c.ok).map((c) => (
        <p key={c.scope} className="rounded-md border border-warn p-3 text-sm text-warn">
          Los pesos vigentes de «{c.scope === "nucleo" ? "núcleo" : c.scope === "bucket" ? "horizontes" : "clases de activo"}» suman {c.sum.toDecimalPlaces(4).toFixed()} %, no 100 %.
        </p>
      ))}
      <form action={saveTargets} className="grid max-w-2xl gap-6">
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Clases de activo (reparto del patrimonio total)</legend>
          <p className="text-muted-foreground text-xs">Lo que más pesa en tu riesgo. Con este objetivo, Patrimonio enseña la banda de rebalanceo de cada clase, el riesgo que tendrías y cuánto aportar para llegar sin vender.</p>
          {classes.map(([id, label]) => (
            <label key={id} className="grid grid-cols-[1fr_7rem] items-center gap-3 text-sm">
              <span>
                {label} <span className="text-muted-foreground text-xs">hoy {pct(nowPct(id))}</span>
              </span>
              <input name={`type:${id}`} inputMode="decimal" autoComplete="off" defaultValue={get("type", id)} placeholder="%" className={inputCls} />
            </label>
          ))}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Núcleo (reparto entre fondos)</legend>
          {core.map((i) => (
            <label key={i.id} className="grid grid-cols-[1fr_7rem] items-center gap-3 text-sm">
              <span>
                {i.name} <span className="text-muted-foreground text-xs">{i.isin}</span>
              </span>
              <input name={`nucleo:${i.id}`} inputMode="decimal" autoComplete="off" defaultValue={get("nucleo", i.id)} placeholder="%" className={inputCls} />
            </label>
          ))}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Horizontes (reparto del patrimonio total)</legend>
          {BUCKETS.map(([id, label]) => (
            <label key={id} className="grid grid-cols-[1fr_7rem] items-center gap-3 text-sm">
              <span>{label}</span>
              <input name={`bucket:${id}`} inputMode="decimal" autoComplete="off" defaultValue={get("bucket", id)} placeholder="%" className={inputCls} />
            </label>
          ))}
        </fieldset>
        <SubmitButton pending="Guardando" className="bg-foreground text-background h-9 w-40 rounded-md disabled:opacity-60">
          Guardar
        </SubmitButton>
      </form>
    </>
  );
}
