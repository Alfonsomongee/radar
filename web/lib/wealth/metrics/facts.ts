// Labels (for the page) and citable facts (for the LLM) of the asset metrics. Each metric enters the
// model as `met.<name>` with its date and source, plus a `ref.<name>` line that says what it means and
// the usual reading, so the model does not invent the meaning. Context only: never moves a verdict.
import type { Facts } from "@/lib/llm/integral";
import type { MetricRow } from "./external";
import type { RiskMetrics } from "./risk";

type Def = { label: string; unit: "x" | "usd" | "pct" | "n" | "idx"; ref: string };

export const METRICS: Record<string, Def> = {
  mvrv: {
    label: "MVRV",
    unit: "x",
    ref: "MVRV = valor de mercado / valor realizado (coste medio al que se movió por última vez cada moneda). Por debajo de 1 el precio está bajo el coste medio agregado; históricamente, valores muy altos (> 3) coincidieron con euforia. Es contexto, no una señal",
  },
  realized_price_usd: { label: "Precio realizado", unit: "usd", ref: "Precio realizado = precio / MVRV: coste medio agregado por moneda en USD. Se ha comportado a veces como soporte" },
  price_usd: { label: "Precio (Coin Metrics)", unit: "usd", ref: "Precio de referencia de Coin Metrics en USD, del mismo día que el resto de métricas on-chain" },
  active_addresses_7d: { label: "Direcciones activas (media 7 días)", unit: "n", ref: "Direcciones que enviaron o recibieron en el día (media de 7 días): uso de la red" },
  active_addresses_vs_90d_pct: { label: "Direcciones activas frente a su media de 90 días", unit: "pct", ref: "Cambio de la media de 7 días de direcciones activas frente a la de 90 días; positivo = más uso que en el trimestre" },
  exchange_inflow_usd_7d: { label: "Entradas a exchanges (7 días)", unit: "usd", ref: "Valor en USD enviado a exchanges en 7 días: presión vendedora potencial (no toda entrada es una venta)" },
  exchange_inflow_vs_90d_pct: { label: "Entradas a exchanges frente a su media de 90 días", unit: "pct", ref: "Cambio de la media de 7 días de entradas a exchanges frente a la de 90 días; muy positivo = más moneda llegando a exchanges que de costumbre" },
  hash_ribbon: { label: "Cinta de hash (SMA30/SMA60)", unit: "x", ref: "Media de 30 días de la tasa de hash de Bitcoin dividida por la de 60 días. Por debajo de 1 los mineros están apagando máquinas (capitulación); la vuelta por encima de 1 se ha leído como fin de la capitulación" },
  crypto_fear_greed: { label: "Miedo y codicia (cripto)", unit: "idx", ref: "Índice de sentimiento de cripto de alternative.me (0 = miedo extremo, 100 = codicia extrema). Fuente: alternative.me" },
  eth_btc_90d_pct: { label: "ETH/BTC, cambio a 90 días", unit: "pct", ref: "Cambio del cociente de precios ETH/BTC en 90 días con nuestros precios: positivo = ETH lo hace mejor que BTC" },
  // Manual monthly snapshot of the funds (form in /patrimonio/[instrumento]).
  ocf_pct: { label: "Gastos corrientes (OCF/TER)", unit: "pct", ref: "Coste anual del fondo en % del patrimonio; es el mejor predictor de cuánto rinde por debajo de su índice" },
  pe: { label: "PER del índice", unit: "x", ref: "Precio / beneficio de las empresas del fondo según la gestora: indica si se entra caro o barato, no cuándo vender" },
  pb: { label: "Precio / valor contable", unit: "x", ref: "Precio / valor contable de las empresas del fondo según la gestora" },
  top10_pct: { label: "Peso de las 10 mayores", unit: "pct", ref: "Porcentaje del fondo en sus 10 mayores posiciones: concentración" },
  nvda_weight_pct: { label: "Peso de NVIDIA dentro del fondo", unit: "pct", ref: "Porcentaje del fondo invertido en NVIDIA: se suma a la NVIDIA que tienes directamente (exposición real)" },
};

export const MANUAL_FUND_METRICS = ["ocf_pct", "pe", "pb", "top10_pct", "nvda_weight_pct"] as const;

const RISK_REF: Record<string, string> = {
  "ref.volatilidad": "Volatilidad anualizada: desviación típica de los rendimientos diarios del último año, anualizada (252 sesiones; 365 en cripto)",
  "ref.caida_maxima": "Caída máxima: peor descenso desde un máximo hasta un mínimo en toda la historia guardada (en %)",
  "ref.caida_actual": "Caída actual: distancia del último cierre al máximo histórico guardado (0 = en máximos)",
  "ref.rentabilidad": "Rentabilidad a 1 año (total) y a 3 y 5 años (anualizada), con nuestros precios en la divisa del instrumento",
};

export function formatMetric(metric: string, value: number | null, text?: string | null): string {
  if (value === null) return "sin dato";
  const u = METRICS[metric]?.unit ?? "n";
  const es = (x: number, d: number) => x.toLocaleString("es-ES", { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const s =
    u === "pct" ? `${es(value, 2)} %` : u === "usd" ? `${es(value, value >= 1000 ? 0 : 2)} USD` : u === "x" ? es(value, 3) : es(value, 0);
  return text ? `${s} (${text})` : s;
}

/** Latest row per (scope, metric). */
export function latestByMetric(rows: MetricRow[]): MetricRow[] {
  const m = new Map<string, MetricRow>();
  for (const r of rows) {
    const k = `${r.scope}|${r.metric}`;
    const cur = m.get(k);
    if (!cur || r.date > cur.date) m.set(k, r);
  }
  return [...m.values()];
}

export const isStale = (date: string, today: string, days = 7) => Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`) > days * 86_400_000;

/** Facts for the LLM: stored metrics (instrument + market) and the risk computed from our prices. */
export function metricFacts(rows: MetricRow[], risk: RiskMetrics | null, today: string): Facts {
  const f: Facts = {};
  for (const r of latestByMetric(rows)) {
    const def = METRICS[r.metric];
    if (!def || r.value === null) continue;
    f[`met.${r.metric}`] = `${formatMetric(r.metric, r.value, r.text_value)} (dato del ${r.date}${isStale(r.date, today) ? ", ANTIGUO" : ""}; fuente: ${r.source})`;
    f[`ref.${r.metric}`] = def.ref;
  }
  if (risk) {
    const p = (x: number | null) => (x === null ? null : `${x.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %`);
    f["met.volatilidad_1a"] = p(risk.volatilityPct);
    f["met.caida_maxima"] = risk.maxDrawdownPct === null ? null : `${p(risk.maxDrawdownPct)} (del ${risk.maxDrawdownFrom} al ${risk.maxDrawdownTo}; historia desde ${risk.firstDate})`;
    f["met.caida_actual"] = p(risk.currentDrawdownPct);
    f["met.rentabilidad_1a"] = p(risk.return1yPct);
    f["met.rentabilidad_3a_anual"] = p(risk.return3yAnnPct);
    f["met.rentabilidad_5a_anual"] = p(risk.return5yAnnPct);
    Object.assign(f, RISK_REF);
  }
  return f;
}
