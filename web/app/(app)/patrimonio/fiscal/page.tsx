import Link from "next/link";
import { Section, Stat, Table, Td } from "@/components/ui-bits";
import * as wealth from "@/lib/wealth/data";
import { type Dec, eur2 } from "@/lib/wealth/money";
import { CATEGORY_LABEL, fiscalYearsFor, INCIDENT_LABEL, TAX_HEADER, taxReport } from "@/lib/wealth/tax-es";

const TYPE_LABEL: Record<string, string> = { dividendo: "Dividendo", interes: "Interés", recompensa: "Recompensa", staking: "Staking", airdrop: "Airdrop" };
const VIA_LABEL: Record<string, string> = { venta: "Venta", permuta: "Permuta", ajuste: "Ajuste" };
const money = (x: Dec) => `${eur2(x)} €`;
const tone = (x: Dec) => (x.isZero() ? "" : x.isNegative() ? "text-loss" : "text-gain");

export default async function FiscalPage({ searchParams }: PageProps<"/patrimonio/fiscal">) {
  const sp = await searchParams;
  const asked = Number(typeof sp.ano === "string" ? sp.ano : NaN);
  const [accounts, instruments, txs, links] = await Promise.all([wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.transferLinks()]);
  const years = fiscalYearsFor(txs);
  const year = years.includes(asked) ? asked : (years[years.length - 1] as number);
  const [r] = taxReport({ txs, instruments, accounts, links, years: [year] });
  if (!r) return null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">Fiscal {year}</h1>
        <div className="flex items-center gap-2">
          <Link href="/patrimonio" className="text-muted-foreground text-sm underline-offset-2 hover:underline">
            ← Patrimonio
          </Link>
          <a href={`/patrimonio/fiscal/csv?ano=${year}`} className="h-9 rounded-md border px-3 text-sm leading-9">
            Descargar CSV
          </a>
        </div>
      </div>
      <p role="note" className="rounded-md border border-warn p-3 text-sm font-medium text-warn">
        {TAX_HEADER}
      </p>
      <div className="flex flex-wrap gap-1 text-sm">
        {years.map((y) => (
          <Link key={y} href={`/patrimonio/fiscal?ano=${y}`} className={`rounded-md border px-2 py-1 ${y === year ? "bg-foreground text-background" : "hover:bg-muted"}`}>
            {y}
          </Link>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Derivado del libro de movimientos en cada carga (FIFO por activo). El ejercicio sigue la fecha de España. El coste incluye la comisión de compra; el valor de transmisión se muestra bruto de la comisión de venta y el resultado ya la descuenta. Reglas provisionales: confírmalas con un asesor.
      </p>

      <Section title="Resumen">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {r.summary.byCategory.map((c) => (
            <Stat key={c.category} label={CATEGORY_LABEL[c.category]} value={<span className={tone(c.netEur)}>{money(c.netEur)}</span>} hint={`${c.count} transmisiones · ganancias ${money(c.gainsEur)} · pérdidas ${money(c.lossesEur)}`} />
          ))}
          <Stat label="Total neto" value={<span className={tone(r.summary.totalNetEur)}>{money(r.summary.totalNetEur)}</span>} hint="suma simple: sin compensaciones entre categorías ni con otros ejercicios" />
        </div>
        {r.summary.byCategory.some((c) => !c.lossesWithWarningEur.isZero()) && (
          <p className="text-xs text-warn">
            Pérdidas con aviso de recompra (podrían no computarse):{" "}
            {r.summary.byCategory
              .filter((c) => !c.lossesWithWarningEur.isZero())
              .map((c) => `${CATEGORY_LABEL[c.category]} ${money(c.lossesWithWarningEur)}`)
              .join(" · ")}
            . Este informe no las excluye.
          </p>
        )}
      </Section>

      <Section title={`Transmisiones (${r.transmissions.length})`}>
        <Table head={["Transmisión", "Activo", "Categoría", "Adquisición", "Cantidad", "Valor transmisión", "Comisión", "Coste", "Resultado", "Plataforma", ""]} empty="Sin transmisiones en este ejercicio.">
          {r.transmissions.map((t, i) => (
            <tr key={`${t.txId}.${t.lotTxId}.${i}`}>
              <Td>{t.date}</Td>
              <Td>
                {t.asset}
                {t.isin ? <span className="text-muted-foreground text-xs"> {t.isin}</span> : null}
              </Td>
              <Td>{CATEGORY_LABEL[t.category]}</Td>
              <Td>
                {t.acquiredAt}
                {t.inherited ? <span className="text-muted-foreground text-xs"> (traspaso)</span> : null}
              </Td>
              <Td>{t.qty.toDecimalPlaces(6).toFixed()}</Td>
              <Td>{money(t.proceedsEur)}</Td>
              <Td>{money(t.feeEur)}</Td>
              <Td>{money(t.costEur)}</Td>
              <Td>
                <span className={tone(t.resultEur)}>{money(t.resultEur)}</span>
              </Td>
              <Td>{t.platform}</Td>
              <Td>
                {t.via !== "venta" ? <span className="text-xs">{VIA_LABEL[t.via]} </span> : null}
                {t.washSale ? <span className="text-xs text-warn">{t.washSale.advisoryOnly ? "aviso cripto" : "recompra"}</span> : null}
              </Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title={`Rendimientos (${r.incomes.length})`}>
        <Table head={["Fecha", "Tipo", "Activo", "Bruto", "Retención", "Neto", "Plataforma", ""]} empty="Sin dividendos, intereses ni recompensas en este ejercicio.">
          {r.incomes.map((i) => (
            <tr key={`${i.txId}.${i.type}`}>
              <Td>{i.date}</Td>
              <Td>{TYPE_LABEL[i.type] ?? i.type}</Td>
              <Td>{i.asset}</Td>
              <Td>{money(i.grossEur)}</Td>
              <Td>{money(i.withholdingEur)}</Td>
              <Td>{money(i.netEur)}</Td>
              <Td>{i.platform}</Td>
              <Td>{i.needsClassification ? <span className="text-xs text-warn">pendiente de clasificar</span> : null}</Td>
            </tr>
          ))}
        </Table>
        {r.incomes.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Total: bruto {money(r.incomeTotals.grossEur)} · retención {money(r.incomeTotals.withholdingEur)} · neto {money(r.incomeTotals.netEur)}. Las recompensas, el staking y los airdrops figuran por su valor en EUR y aún no están clasificados.
          </p>
        )}
      </Section>

      <Section title={`Incidencias (${r.incidents.length})`}>
        {r.incidents.length === 0 ? (
          <p className="text-muted-foreground text-sm">Sin incidencias en este ejercicio.</p>
        ) : (
          <Table head={["Fecha", "Tipo", "Detalle"]}>
            {r.incidents.map((i, k) => (
              <tr key={k}>
                <Td>{i.date ?? "—"}</Td>
                <Td>{INCIDENT_LABEL[i.group]}</Td>
                <Td>{i.message}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </>
  );
}
