import "server-only";
import type { Facts } from "@/lib/llm/integral";
import * as wealth from "@/lib/wealth/data";
import type { MetricRow } from "./external";
import { latestByMetric, metricFacts } from "./facts";
import { changePct, type Close, ratioSeries, type RiskMetrics, riskMetrics } from "./risk";

export type MetricContext = { rows: MetricRow[]; risk: RiskMetrics | null; facts: Facts };

const closes = (ps: { date: string; price: string }[]): Close[] => ps.map((p) => ({ date: p.date, close: Number(p.price) }));

/**
 * Everything the page and the LLM explanation show about one instrument beyond its verdict: the stored
 * external metrics (and the market-wide ones that matter for it), the risk computed from our own prices
 * and, for BTC/ETH, the ETH/BTC relative strength. Missing data simply leaves things out.
 */
export async function metricContext(instrumentId: string, today: string): Promise<MetricContext> {
  const instruments = await wealth.instruments();
  const ins = instruments.find((i) => i.id === instrumentId);
  if (!ins) return { rows: [], risk: null, facts: {} };
  const crypto = ins.kind === "cripto";
  const [stored, history] = await Promise.all([wealth.metrics(crypto ? [ins.id, "mercado"] : [ins.id]), wealth.priceHistory(ins.id)]);
  const rows: MetricRow[] = latestByMetric(stored.filter((r) => r.scope === ins.id || r.metric === "crypto_fear_greed"));
  const risk = riskMetrics(closes(history), crypto);

  if (crypto && (ins.ticker === "BTC" || ins.ticker === "ETH")) {
    const btc = instruments.find((i) => i.kind === "cripto" && i.ticker === "BTC");
    const eth = instruments.find((i) => i.kind === "cripto" && i.ticker === "ETH");
    if (btc && eth) {
      const [hb, he] = await Promise.all([btc.id === ins.id ? history : wealth.priceHistory(btc.id), eth.id === ins.id ? history : wealth.priceHistory(eth.id)]);
      const ratio = ratioSeries(closes(he), closes(hb));
      const ch = changePct(ratio, 90);
      const last = ratio[ratio.length - 1];
      if (ch !== null && last) rows.push({ scope: ins.id, metric: "eth_btc_90d_pct", date: last.date, value: ch, source: "precios propios (pf_prices)" });
    }
  }
  return { rows, risk, facts: metricFacts(rows, risk, today) };
}
