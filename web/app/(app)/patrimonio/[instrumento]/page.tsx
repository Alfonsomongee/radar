import Link from "next/link";
import { notFound } from "next/navigation";
import { AssetMetrics } from "@/components/asset-metrics";
import { ChartEmbed } from "@/components/charts/chart-embed";
import { LineChart } from "@/components/line-chart";
import { normalizeSymbol } from "@/lib/charts/symbols";
import { WealthExplanation } from "@/components/wealth-explanation";
import { Section, Stat, Table, Td } from "@/components/ui-bits";
import { date, eur, num } from "@/lib/format";
import * as wealth from "@/lib/wealth/data";
import { balances } from "@/lib/wealth/ledger";
import { deriveLots } from "@/lib/wealth/lots";
import { D, ZERO } from "@/lib/wealth/money";
import { TX_LABEL } from "@/lib/wealth/types";
import { metricContext } from "@/lib/wealth/metrics/load";
import { latestPrices, unitPriceEur } from "@/lib/wealth/valuation";

const UUID = /^[0-9a-f-]{36}$/i;
const nn = (x: { toNumber: () => number } | null | undefined) => (x ? x.toNumber() : null);

export default async function InstrumentPage({ params, searchParams }: PageProps<"/patrimonio/[instrumento]">) {
  const { instrumento } = await params;
  const sp = await searchParams;
  const msg = typeof sp.msg === "string" ? sp.msg : "";
  if (!UUID.test(instrumento)) notFound();
  const [instruments, accounts, txs, links, history, recent] = await Promise.all([
    wealth.instruments(), wealth.accounts(), wealth.transactions(), wealth.transferLinks(), wealth.priceHistory(instrumento), wealth.recentPrices(),
  ]);
  const ins = instruments.find((i) => i.id === instrumento);
  if (!ins) notFound();
  const today = new Date().toISOString().slice(0, 10);
  const [analysis, metrics] = await Promise.all([wealth.analysesFor(ins.id, 1).then((a) => a[0] ?? null), metricContext(ins.id, today)]);
  const explanations = analysis ? await wealth.explanations([analysis.id]) : [];
  const all = deriveLots(txs, instruments, links);
  const lots = all.open.filter((l) => l.instrumentId === ins.id);
  const disposals = all.disposals.filter((d) => d.instrumentId === ins.id);
  const mine = txs.filter((t) => t.instrument_id === ins.id || t.counter_instrument_id === ins.id);
  const ecb = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const latest = latestPrices(recent);
  const fx = ecb ? latest.get(ecb.id)?.price ?? null : null;
  const pe = unitPriceEur(ins, latest, fx);
  const qty = balances(txs).filter((b) => b.instrument_id === ins.id).reduce((s, b) => s.plus(b.quantity), ZERO);
  const value = pe ? qty.times(pe) : null;
  const cost = lots.reduce((s, l) => s.plus(l.costEur), ZERO);
  const realized = disposals.reduce((s, d) => s.plus(d.gainEur), ZERO);
  const issues = all.issues.filter((i) => i.instrumentId === ins.id);
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;
  // Listed in the US (stocks, ETFs) or BTC / ETH: the full chart module can draw it. Anything else (funds, bank products) keeps the EUR price line.
  const chartSymbol =
    ins.kind === "accion" || ins.kind === "etf"
      ? ins.price_source === "alpaca" && ins.ticker
        ? normalizeSymbol(ins.ticker)
        : null
      : ins.kind === "cripto"
        ? ({ BTC: "BTCUSDT", ETH: "ETHUSDT" } as Record<string, string>)[(ins.ticker ?? "").toUpperCase()] ?? null
        : null;

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-[28px] leading-tight font-light tracking-tight">
          {ins.ticker ?? ins.name} <span className="text-muted-foreground text-sm font-normal">{ins.name}{ins.isin ? ` · ${ins.isin}` : ""}</span>
        </h1>
        <Link href="/patrimonio/analizador" title="Analiza todas tus posiciones y guarda el veredicto (docs/ANALYZER.md)" className="rounded-md border px-3 py-1 text-sm hover:bg-muted">
          ANALIZAR
        </Link>
      </div>
      {msg && (
        <p role="status" className={`rounded-md border p-3 text-sm ${/no se pudo|aviso|falta|tope|necesita/i.test(msg) ? "border-warn text-warn" : "border-gain text-gain"}`}>
          {msg}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Cantidad" value={qty.toDecimalPlaces(ins.kind === "cripto" ? 8 : 4).toFixed()} />
        <Stat label="Valor" value={eur(nn(value))} hint={pe ? `${num(nn(pe), 4)} € por unidad` : "sin precio"} />
        <Stat label="Coste (lotes abiertos)" value={eur(nn(cost))} />
        <Stat label="Latente" value={value ? eur(nn(value.minus(cost))) : "—"} />
        <Stat label="Realizado (FIFO)" value={eur(nn(realized))} hint="orientativo" />
      </div>

      <Section title="Precio">
        {chartSymbol ? (
          <>
            <ChartEmbed symbol={chartSymbol} name={ins.name} params={sp} />
            <p className="text-muted-foreground text-xs">Cotización de mercado en dólares (Alpaca o Binance), con las mismas herramientas que Gráficos. El valor de tu posición en euros está en las cifras de arriba.</p>
          </>
        ) : history.length < 2 ? (
          <p className="text-muted-foreground text-sm">Sin histórico de precios: pulsa «Actualizar precios» en /patrimonio.</p>
        ) : (
          <LineChart lines={[{ title: `${ins.currency}`, color: "ink", points: history.map((h) => ({ date: h.date, value: Number(h.price) })) }]} />
        )}
      </Section>

      <Section title="Métricas">
        <AssetMetrics ctx={metrics} instrumentId={ins.id} kind={ins.kind} today={today} />
      </Section>

      {issues.length > 0 && (
        <Section title="Incidencias">
          <ul className="list-disc pl-5 text-sm">
            {issues.map((i, k) => (
              <li key={k}>
                <span className="text-muted-foreground">[{i.code}]</span> {i.message}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Lotes abiertos (FIFO)">
        <Table head={["Adquisición", "Cantidad", "Coste", "Origen", "Revisar"]} empty="Sin lotes abiertos.">
          {lots.sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt)).map((l) => (
            <tr key={l.id}>
              <Td>{date(l.acquiredAt)}</Td>
              <Td>{l.qty.toDecimalPlaces(8).toFixed()}</Td>
              <Td>{eur(l.costEur.toNumber(), 2)}</Td>
              <Td>{l.origin}</Td>
              <Td>{l.review ? "sí" : ""}</Td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Historial de movimientos">
        <Table head={["Fecha", "Tipo", "Cuenta", "Cantidad", "Contrapartida", "Comisión", "Estado", ""]} empty="Sin movimientos.">
          {[...mine].reverse().map((t) => (
            <tr key={t.id}>
              <Td>{date(t.occurred_at)}</Td>
              <Td>{TX_LABEL[t.type]}</Td>
              <Td>{accName(t.account_id)}</Td>
              <Td>{D(t.quantity).toDecimalPlaces(8).toFixed()}</Td>
              <Td>{t.counter_quantity ? `${D(t.counter_quantity).toDecimalPlaces(2).toFixed()} ${instruments.find((i) => i.id === t.counter_instrument_id)?.ticker ?? ""}` : ""}</Td>
              <Td>{D(t.fee).isZero() ? "" : D(t.fee).toFixed()}</Td>
              <Td>{t.status === "revisar" ? `revisar${t.review_reason ? `: ${t.review_reason}` : ""}` : "ok"}</Td>
              <Td>
                <Link href={`/patrimonio/movimiento/${t.id}`} className="text-xs underline">
                  corregir
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      </Section>
      <Section title="Análisis y explicación">
        {analysis ? (
          <>
            <p className="text-sm">
              Último veredicto del motor: <strong>{analysis.verdict.replace("_", " ")}</strong>
              {analysis.score === null ? "" : ` · puntuación ${Number(analysis.score).toFixed(1)}`} · datos a {analysis.as_of}. Se calcula en <Link href="/patrimonio/analizador" className="underline">el analizador</Link>; aquí solo se explica.
            </p>
            <WealthExplanation analysisId={analysis.id} rows={explanations} returnTo={`/patrimonio/${ins.id}`} />
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Aún no hay análisis de esta posición. Pulsa ANALIZAR en <Link href="/patrimonio/analizador" className="underline">el analizador</Link> y vuelve aquí para pedir la explicación.
          </p>
        )}
      </Section>
    </>
  );
}
