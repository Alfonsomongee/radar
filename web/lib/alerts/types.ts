export const ALERT_PROFILES = ["spot_dca", "swing_tactico", "regimen", "riesgo"] as const;
export type AlertProfile = (typeof ALERT_PROFILES)[number];

export const ALERT_TIMEFRAMES = ["1D", "1W", "1M", "intraday"] as const;
export type AlertTimeframe = (typeof ALERT_TIMEFRAMES)[number];

export const ALERT_EVALUATION_MODES = ["candle_close", "intraday"] as const;
export type AlertEvaluationMode = (typeof ALERT_EVALUATION_MODES)[number];

export const ALERT_SEVERITIES = ["info", "opportunity", "high_conviction", "risk_warning"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_MESSAGE_STATUSES = ["unread", "read", "dismissed", "snoozed"] as const;
export type AlertMessageStatus = (typeof ALERT_MESSAGE_STATUSES)[number];

export const COMPARE_OPS = ["lte", "lt", "gte", "gt"] as const;
export type CompareOp = (typeof COMPARE_OPS)[number];

export const INDICATOR_COMPARE_OPS = ["lte", "lt", "gte", "gt", "cross_above", "cross_below"] as const;
export type IndicatorCompareOp = (typeof INDICATOR_COMPARE_OPS)[number];

export const METRIC_KEYS = [
  "close",
  "sma20",
  "ema21",
  "sma30",
  "sma50",
  "sma200",
  "bb_upper",
  "bb_mid",
  "bb_lower",
  "bb_bandwidth_pct",
  "donchian_upper",
  "donchian_mid",
  "donchian_lower",
  "donchian_gh",
  "avwap",
  "avwap_upper1",
  "avwap_lower1",
  "avwap_upper2",
  "avwap_lower2",
  "rsi",
  "rsi_ma",
  "rvol",
  "cvd",
  "cvd_daily_delta",
  "coinbase_premium",
  "tsmom_trend_z",
  "tsmom_weight",
  "ext_z",
  "yz_percentile",
  "yz_annual_pct",
  "amihud_z",
  "abnormal_vol_eta",
  "mayer_multiple",
  "drawdown_pct",
  "ulcer_index",
  "atr_abs",
  "atr_pct",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export const PRICE_INDICATOR_KEYS = [
  "bb_lower",
  "bb_mid",
  "bb_upper",
  "sma20",
  "ema21",
  "sma30",
  "sma50",
  "sma200",
  "avwap",
  "avwap_lower1",
  "avwap_lower2",
  "avwap_upper1",
  "avwap_upper2",
  "donchian_lower",
  "donchian_upper",
  "atr_stop",
] as const;
export type PriceIndicatorKey = (typeof PRICE_INDICATOR_KEYS)[number];

export type ConditionNode =
  | { type: "and"; conditions: ConditionNode[] }
  | { type: "or"; conditions: ConditionNode[] }
  | { type: "price_lte"; value: number; consecutive_bars?: number }
  | { type: "price_gte"; value: number; consecutive_bars?: number }
  | { type: "price_in_zone"; min: number; max: number; consecutive_bars?: number }
  | { type: "cross_above"; level: number }
  | { type: "cross_below"; level: number }
  | { type: "metric_compare"; metric: MetricKey; op: CompareOp; value: number; consecutive_bars?: number }
  | { type: "close_vs_indicator"; indicator: PriceIndicatorKey; op: IndicatorCompareOp; consecutive_bars?: number }
  | { type: "smc_event"; event: "choch" | "bos" | "sweep"; direction: "bull" | "bear"; require_confirmed?: boolean; lookback_bars?: number }
  | { type: "rsi_divergence"; direction: "bullish" | "bearish"; require_confirmed?: boolean; lookback_bars?: number }
  | { type: "crash_rebound"; consecutive_bars?: number };

export type AlertRule = {
  id: string;
  slug?: string | null;
  symbol: string;
  name: string;
  description?: string;
  profile: AlertProfile;
  timeframe: AlertTimeframe;
  evaluation_mode: AlertEvaluationMode;
  condition_tree: ConditionNode;
  severity: AlertSeverity;
  cooldown_hours: number;
  one_shot: boolean;
  enabled: boolean;
  snoozed_until?: string | null;
  last_triggered_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type AlertRuleDraft = Omit<AlertRule, "id" | "created_at" | "updated_at" | "last_triggered_at" | "snoozed_until">;

export type MetricsSnapshot = {
  price: number | null;
  atr_1d: number | null;
  stop_1_5x_atr: number | null;
  yz_percentile: number | null;
  coinbase_premium: number | null;
  cvd_delta: number | null;
  rvol: number | null;
  rsi?: number | null;
  mayer_multiple?: number | null;
  ext_z?: number | null;
  tsmom_trend_z?: number | null;
  cvd?: number | null;
};

export type AlertMessage = {
  id: string;
  rule_id: string;
  symbol: string;
  timeframe: AlertTimeframe;
  candle_time: string;
  status: AlertMessageStatus;
  is_provisional: boolean;
  title: string;
  summary: string;
  metrics_snapshot: MetricsSnapshot;
  target_url: string;
  created_at: string;
  /** Enriched from joined alert_rules when listing inbox messages. */
  profile?: AlertProfile;
  severity?: AlertSeverity;
  rule_name?: string;
};

export type AlertMessageInsert = Omit<AlertMessage, "id" | "created_at" | "profile" | "severity" | "rule_name">;

export const PROFILE_LABEL: Record<AlertProfile, string> = {
  spot_dca: "DCA",
  swing_tactico: "Swing",
  regimen: "Régimen",
  riesgo: "Riesgo",
};

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  info: "Info",
  opportunity: "Oportunidad",
  high_conviction: "Alta convicción",
  risk_warning: "Riesgo",
};

export const METRIC_LABEL: Record<MetricKey, string> = {
  close: "Cierre",
  sma20: "SMA 20",
  ema21: "EMA 21",
  sma30: "SMA 30",
  sma50: "SMA 50",
  sma200: "SMA 200",
  bb_upper: "BB superior",
  bb_mid: "BB central",
  bb_lower: "BB inferior",
  bb_bandwidth_pct: "BB Bandwidth %",
  donchian_upper: "Donchian superior",
  donchian_mid: "Donchian medio",
  donchian_lower: "Donchian inferior",
  donchian_gh: "Donchian GH",
  avwap: "AVWAP",
  avwap_upper1: "AVWAP +1σ",
  avwap_lower1: "AVWAP −1σ",
  avwap_upper2: "AVWAP +2σ",
  avwap_lower2: "AVWAP −2σ",
  rsi: "RSI (14)",
  rsi_ma: "RSI MA (14)",
  rvol: "RVOL (20)",
  cvd: "CVD",
  cvd_daily_delta: "Delta diario CVD",
  coinbase_premium: "Coinbase Premium (%)",
  tsmom_trend_z: "TSMOM trend_z",
  tsmom_weight: "TSMOM peso",
  ext_z: "Extensión corto plazo (z)",
  yz_percentile: "Volatilidad YZ (percentil)",
  yz_annual_pct: "Volatilidad YZ (%)",
  amihud_z: "Amihud ILLIQ (z)",
  abnormal_vol_eta: "Volumen anormal (η)",
  mayer_multiple: "Mayer Multiple",
  drawdown_pct: "Drawdown (%)",
  ulcer_index: "Ulcer Index",
  atr_abs: "ATR (14) $",
  atr_pct: "ATR (14) %",
};

export const PRICE_INDICATOR_LABEL: Record<PriceIndicatorKey, string> = {
  bb_lower: "BB inferior",
  bb_mid: "BB central",
  bb_upper: "BB superior",
  sma20: "SMA 20",
  ema21: "EMA 21",
  sma30: "SMA 30",
  sma50: "SMA 50",
  sma200: "SMA 200",
  avwap: "AVWAP",
  avwap_lower1: "AVWAP −1σ",
  avwap_lower2: "AVWAP −2σ",
  avwap_upper1: "AVWAP +1σ",
  avwap_upper2: "AVWAP +2σ",
  donchian_lower: "Donchian inferior",
  donchian_upper: "Donchian superior",
  atr_stop: "ATR Trailing Stop",
};

export const OP_SYMBOL: Record<IndicatorCompareOp, string> = {
  lte: "≤",
  lt: "<",
  gte: "≥",
  gt: ">",
  cross_above: "cruza por encima de",
  cross_below: "cruza por debajo de",
};

const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isValidConsecutive = (v: unknown): boolean => v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30);

export function validateConditionTree(node: unknown, depth = 0): { ok: true; node: ConditionNode } | { ok: false; error: string } {
  if (depth > 6) return { ok: false, error: "Árbol de condiciones demasiado profundo (máximo 6 niveles)." };
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    return { ok: false, error: "La condición debe ser un objeto JSON válido." };
  }
  const n = node as Record<string, unknown>;
  const type = n.type;
  if (type === "and" || type === "or") {
    if (!Array.isArray(n.conditions) || n.conditions.length === 0 || n.conditions.length > 12) {
      return { ok: false, error: `El operador ${type.toUpperCase()} necesita entre 1 y 12 subcondiciones.` };
    }
    for (const child of n.conditions) {
      const res = validateConditionTree(child, depth + 1);
      if (!res.ok) return res;
    }
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "price_lte" || type === "price_gte") {
    if (!isFiniteNum(n.value) || n.value <= 0) return { ok: false, error: "El umbral de precio debe ser un número positivo." };
    if (!isValidConsecutive(n.consecutive_bars)) return { ok: false, error: "consecutive_bars debe ser un entero entre 1 y 30." };
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "price_in_zone") {
    if (!isFiniteNum(n.min) || !isFiniteNum(n.max) || n.min <= 0 || n.min > n.max) {
      return { ok: false, error: "La zona de precio requiere min > 0 y min <= max." };
    }
    if (!isValidConsecutive(n.consecutive_bars)) return { ok: false, error: "consecutive_bars debe ser un entero entre 1 y 30." };
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "cross_above" || type === "cross_below") {
    if (!isFiniteNum(n.level) || n.level <= 0) return { ok: false, error: "El nivel de cruce debe ser un número positivo." };
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "metric_compare") {
    if (typeof n.metric !== "string" || !(METRIC_KEYS as readonly string[]).includes(n.metric)) {
      return { ok: false, error: `Métrica no soportada: ${String(n.metric)}.` };
    }
    if (typeof n.op !== "string" || !(COMPARE_OPS as readonly string[]).includes(n.op)) {
      return { ok: false, error: `Operador no soportado: ${String(n.op)}.` };
    }
    if (!isFiniteNum(n.value)) return { ok: false, error: "El valor de comparación debe ser numérico." };
    if (!isValidConsecutive(n.consecutive_bars)) return { ok: false, error: "consecutive_bars debe ser un entero entre 1 y 30." };
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "close_vs_indicator") {
    if (typeof n.indicator !== "string" || !(PRICE_INDICATOR_KEYS as readonly string[]).includes(n.indicator)) {
      return { ok: false, error: `Indicador de precio no soportado: ${String(n.indicator)}.` };
    }
    if (typeof n.op !== "string" || !(INDICATOR_COMPARE_OPS as readonly string[]).includes(n.op)) {
      return { ok: false, error: `Operador no soportado: ${String(n.op)}.` };
    }
    if (!isValidConsecutive(n.consecutive_bars)) return { ok: false, error: "consecutive_bars debe ser un entero entre 1 y 30." };
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "smc_event") {
    if (n.event !== "choch" && n.event !== "bos" && n.event !== "sweep") {
      return { ok: false, error: "Evento SMC debe ser choch, bos o sweep." };
    }
    if (n.direction !== "bull" && n.direction !== "bear") {
      return { ok: false, error: "Dirección SMC debe ser bull o bear." };
    }
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "rsi_divergence") {
    if (n.direction !== "bullish" && n.direction !== "bearish") {
      return { ok: false, error: "Dirección de divergencia RSI debe ser bullish o bearish." };
    }
    return { ok: true, node: node as ConditionNode };
  }
  if (type === "crash_rebound") {
    if (!isValidConsecutive(n.consecutive_bars)) return { ok: false, error: "consecutive_bars debe ser un entero entre 1 y 30." };
    return { ok: true, node: node as ConditionNode };
  }
  return { ok: false, error: `Tipo de condición no reconocido: ${String(type)}.` };
}

export function idempotencyKey(parts: { rule_id: string; symbol: string; timeframe: AlertTimeframe; candle_time: string }): string {
  return `${parts.rule_id}|${parts.symbol.toUpperCase()}|${parts.timeframe}|${parts.candle_time}`;
}
