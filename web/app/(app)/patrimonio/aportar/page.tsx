import Form from "next/form";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { Section, Table, Td, inputCls } from "@/components/ui-bits";
import * as radar from "@/lib/data";
import { eur } from "@/lib/format";
import { planContribution } from "@/lib/wealth/contribution";
import * as wealth from "@/lib/wealth/data";
import { deriveLots } from "@/lib/wealth/lots";
import { D } from "@/lib/wealth/money";
import { currentTargets } from "@/lib/wealth/targets";
import { latestPrices, valuate } from "@/lib/wealth/valuation";

const pp = (x: number) => `${x.toLocaleString("es-ES", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`;
const amountParam = (x: unknown, dflt: number) => {
  const n = typeof x === "string" ? Number(x.replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? n : dflt;
};

/** «Aportación inteligente»: split of a new contribution between the core funds towards the target allocation. */
export default async function ContributionPage({ searchParams }: PageProps<"/patrimonio/aportar">) {
  const sp = await searchParams;
  const amount = amountParam(sp.importe, 0);
  const minOrder = amountParam(sp.minimo, 0);
  const step = amountParam(sp.paso, 1) || 1;
  const today = new Date().toISOString().slice(0, 10);
  const [accounts, instruments, txs, links, prices, targetRows] = await Promise.all([
    wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.transferLinks(), wealth.recentPrices(), wealth.targets(),
  ]);
  const latest = latestPrices(prices);
  const ecb = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const fxRow = ecb ? latest.get(ecb.id) : undefined;
  const radarFx = fxRow ? null : await radar.latestEurusd().catch(() => null);
  const v = valuate(txs, instruments, accounts, deriveLots(txs, instruments, links).open, latest, fxRow ? fxRow.price : radarFx ? D(radarFx.eurusd) : null);
  const core = v.positions.filter((p) => p.instrument.kind === "fondo" && p.instrument.analyzer_profile === "nucleo");
  const targets = currentTargets(targetRows, today).filter((t) => t.scope === "nucleo");
  const name = (id: string) => instruments.find((i) => i.id === id)?.name ?? id;
  const plan = planContribution(
    core.map((p) => ({ id: p.instrument.id, valueEur: p.valueEur ? p.valueEur.toNumber() : 0 })),
    targets.map((t) => ({ id: t.scope_id, targetPct: Number(t.target_pct) })),
    amount,
    { minOrderEur: minOrder, stepEur: step },
  );
  const unpriced = core.filter((p) => !p.valueEur);

  return (
    <>
      <h1 className="text-[28px] leading-tight font-light tracking-tight">Aportación inteligente</h1>
      <p className="text-muted-foreground text-sm">
        Reparte una aportación nueva entre los fondos del núcleo para acercarte lo más posible a tu <Link href="/patrimonio/objetivo" className="underline">asignación objetivo</Link>,
        solo comprando (vender fondos tributa). Es un cálculo, no una recomendación; las órdenes las das tú en el bróker.
      </p>
      <Form action="/patrimonio/aportar" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          Importe a aportar (€)
          <input name="importe" inputMode="decimal" defaultValue={amount || ""} required className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          Orden mínima por fondo (€)
          <input name="minimo" inputMode="decimal" defaultValue={minOrder || ""} placeholder="0" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          Redondear a (€)
          <input name="paso" inputMode="decimal" defaultValue={step} className={inputCls} />
        </label>
        <SubmitButton pending="Calculando" className="bg-foreground text-background h-9 rounded-md px-3 disabled:opacity-60">
          Calcular
        </SubmitButton>
      </Form>
      {targets.length === 0 && <p className="text-sm text-warn">No hay asignación objetivo del núcleo: defínela en /patrimonio/objetivo.</p>}
      {unpriced.length > 0 && <p className="text-sm text-warn">Sin precio: {unpriced.map((p) => p.instrument.name).join(", ")}. Pulsa «Actualizar precios».</p>}
      {plan.warnings.map((w) => (
        <p key={w} className="text-sm text-warn">{w}</p>
      ))}
      <Section title={amount > 0 ? `Reparto de ${eur(amount, 2)}` : "Pesos actuales"}>
        <Table head={["Fondo", "Peso actual", "Objetivo", "Aportar", "Peso después"]} empty="No hay fondos en el núcleo.">
          {plan.allocations.map((a) => (
            <tr key={a.id}>
              <Td>{name(a.id)}</Td>
              <Td className="tabular-nums">{pp(a.beforePct)}</Td>
              <Td className="tabular-nums">{pp(a.targetPct)}</Td>
              <Td className="font-semibold tabular-nums">{amount > 0 ? eur(a.amountEur, 2) : "—"}</Td>
              <Td className="tabular-nums">{amount > 0 ? pp(a.afterPct) : "—"}</Td>
            </tr>
          ))}
        </Table>
        {plan.unassignedEur > 0.005 && <p className="text-muted-foreground text-sm">Sin asignar por el redondeo: {eur(plan.unassignedEur, 2)}.</p>}
      </Section>
    </>
  );
}
