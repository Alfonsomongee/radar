import { type ChartState, defaultChartState, type IndicatorId, serializeChartState } from "../charts/chart-state";
import { computeIndicators } from "../charts/compute";
import { riskHud } from "../charts/hud";
import { anchoredVwap, anchorIndexFor } from "../charts/indicators/avwap";
import { ok, type Series } from "../charts/indicators/core";
import { barDelta } from "../charts/indicators/panes";
import { analyzeSmc } from "../charts/indicators/smc";
import { symbolKind } from "../charts/symbols";
import type { Tf } from "../charts/timeframes";
import type { Bar } from "../charts/types";
import type { AlertRule, AlertTimeframe, ConditionNode, MetricKey, MetricsSnapshot, PriceIndicatorKey } from "./types";

export type SmcEventRecord = {
  event: "choch" | "bos" | "sweep";
  direction: "bull" | "bear";
  index: number;
  level: number;
  /** True only when the break/sweep closed on a closed candle against a k=5 confirmed swing. */
  confirmed: boolean;
};

export type RsiDivergenceRecord = {
  direction: "bullish" | "bearish";
  fromIndex: number;
  toIndex: number;
  confirmedIndex: number;
};

export type DailyRiskMetrics = {
  atr_1d: number | null;
  yz_percentile: number | null;
  coinbase_premium: number | null;
  cvd_delta: number | null;
  rvol: number | null;
  sma200_1d: number | null;
  rsi_1d: number | null;
  ext_z_1d: number | null;
  tsmom_trend_z_1d: number | null;
  cvd_1d: number | null;
};

export type AlertSeriesContext = {
  symbol: string;
  timeframe: AlertTimeframe;
  bars: Bar[];
  lastBarClosed: boolean;
  lastClosedIndex: number;
  liveIndex: number;
  livePrice?: number | null;
  metrics: Partial<Record<MetricKey, Series>>;
  priceIndicators: Partial<Record<PriceIndicatorKey, Series>>;
  crashRebound: (boolean | null)[];
  smcEvents: SmcEventRecord[];
  rsiDivergences: RsiDivergenceRecord[];
  dailyRisk?: DailyRiskMetrics;
};

export function alertTimeframeToChartTf(tf: AlertTimeframe): Tf {
  if (tf === "1W") return "1w";
  if (tf === "1M") return "1M";
  return "1d";
}

/** UTC close timestamp (Unix seconds) for a candle whose UTC open timestamp is `openSec`. */
export function barCloseSec(openSec: number, tf: AlertTimeframe): number {
  if (tf === "1D" || tf === "intraday") return openSec + 86_400;
  if (tf === "1W") return openSec + 7 * 86_400;
  const d = new Date(openSec * 1000);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
}

/** Whether a candle with UTC open time `openSec` is fully closed at `nowMs`. */
export function isBarClosedAt(openSec: number, tf: AlertTimeframe, nowMs: number): boolean {
  return Math.floor(nowMs / 1000) >= barCloseSec(openSec, tf);
}

const ALERT_ACTIVE_INDICATORS: ReadonlySet<IndicatorId> = new Set<IndicatorId>([
  "sma20",
  "ema21",
  "sma30",
  "sma50",
  "sma200",
  "bb",
  "ats",
  "cvd",
  "rvol",
  "prem",
  "rsi",
  "atr",
  "donch",
  "volreg",
  "advol",
  "tsmom",
  "shext",
  "tail",
]);

const round2 = (v: number | null | undefined): number | null => (ok(v) ? Math.round(v * 100) / 100 : null);

function latestAt(series: Series | undefined, idx: number): number | null {
  if (!series || idx < 0 || idx >= series.length) return null;
  const v = series[idx];
  return ok(v) ? v : null;
}

export type BuildContextInput = {
  symbol: string;
  timeframe: AlertTimeframe;
  bars: Bar[];
  coinbaseBars?: Bar[] | null;
  avwapAnchorSec?: number | null;
  nowMs?: number;
  /** Override whether the last bar in `bars` is closed (otherwise derived from `nowMs`). */
  lastBarClosed?: boolean;
  /** Explicit live price (used in `intraday` mode when newer than the last daily bar). */
  livePrice?: number | null;
  /** Pre-extracted daily risk context (used when evaluating 1W / 1M / intraday rules so cards still display ATR 1D and YZ). */
  dailyRisk?: DailyRiskMetrics;
};

/**
 * Pure feature context builder that strictly reuses the platform's existing indicator modules
 * (`computeIndicators`, `analyzeSmc`, `anchoredVwap`, `barDelta`, `riskHud`).
 */
export function buildAlertContextFromBars(input: BuildContextInput): AlertSeriesContext {
  const { symbol, timeframe, bars } = input;
  const nowMs = input.nowMs ?? Date.now();
  const chartTf = alertTimeframeToChartTf(timeframe);
  const kind = symbolKind(symbol);
  const liveIndex = bars.length - 1;
  const lastBar = liveIndex >= 0 ? (bars[liveIndex] as Bar) : null;
  const lastBarClosed =
    input.lastBarClosed !== undefined ? input.lastBarClosed : lastBar ? isBarClosedAt(lastBar.t, timeframe, nowMs) : false;
  const lastClosedIndex = liveIndex < 0 ? -1 : lastBarClosed ? liveIndex : liveIndex - 1;

  if (bars.length === 0) {
    return {
      symbol,
      timeframe,
      bars,
      lastBarClosed: false,
      lastClosedIndex: -1,
      liveIndex: -1,
      livePrice: input.livePrice ?? null,
      metrics: {},
      priceIndicators: {},
      crashRebound: [],
      smcEvents: [],
      rsiDivergences: [],
      dailyRisk: input.dailyRisk,
    };
  }

  const computed = computeIndicators({
    bars,
    tf: chartTf,
    kind,
    active: ALERT_ACTIVE_INDICATORS,
    cvd: "continuous",
    ats: 2,
    bench: null,
    coinbase: input.coinbaseBars ?? null,
    symbol,
  });

  const ribbonById = new Map((computed.ribbon?.lines ?? []).map((l) => [l.id, l.values]));
  const closes: Series = bars.map((b) => (ok(b.c) ? b.c : null));
  const sma200 = ribbonById.get("sma200");
  const mayer: Series = closes.map((c, i) => {
    const s = sma200?.[i];
    return ok(c) && ok(s) && s > 0 ? c / s : null;
  });

  const realCvd = bars.every((b) => ok(b.tb));
  const cvdDailyDelta: Series = bars.map((b) => barDelta(b, realCvd));

  const avAnchorIdx = input.avwapAnchorSec != null ? anchorIndexFor(bars, input.avwapAnchorSec) : null;
  const av = avAnchorIdx !== null ? anchoredVwap(bars, avAnchorIdx) : null;

  const yzAnnPct: Series | undefined = computed.volreg?.values.map((v) => (ok(v) ? v * 100 : null));
  const ddPct: Series | undefined = computed.tail?.drawdownFromPeak.map((v) => (ok(v) ? v * 100 : null));

  const metrics: Partial<Record<MetricKey, Series>> = {
    close: closes,
    sma20: ribbonById.get("sma20"),
    ema21: ribbonById.get("ema21"),
    sma30: ribbonById.get("sma30"),
    sma50: ribbonById.get("sma50"),
    sma200,
    bb_upper: computed.bb?.upper,
    bb_mid: computed.bb?.mid,
    bb_lower: computed.bb?.lower,
    bb_bandwidth_pct: computed.bb?.bandwidthPct,
    donchian_upper: computed.donch?.upper,
    donchian_mid: computed.donch?.mid,
    donchian_lower: computed.donch?.lower,
    donchian_gh: computed.donch?.gh,
    avwap: av?.vwap,
    avwap_upper1: av?.upper1,
    avwap_lower1: av?.lower1,
    avwap_upper2: av?.upper2,
    avwap_lower2: av?.lower2,
    rsi: computed.rsi?.rsi,
    rsi_ma: computed.rsi?.ma,
    rvol: computed.rvol,
    cvd: computed.cvd?.values,
    cvd_daily_delta: cvdDailyDelta,
    coinbase_premium: computed.prem,
    tsmom_trend_z: computed.tsmom?.trendZ,
    tsmom_weight: computed.tsmom?.targetWeight,
    ext_z: computed.shext?.extZ,
    yz_percentile: computed.volreg?.pct,
    yz_annual_pct: yzAnnPct,
    amihud_z: computed.advol?.illiqZ,
    abnormal_vol_eta: computed.advol?.eta,
    mayer_multiple: mayer,
    drawdown_pct: ddPct,
    ulcer_index: computed.tail?.ulcerIndex,
    atr_abs: computed.atr?.abs,
    atr_pct: computed.atr?.pct,
  };

  const priceIndicators: Partial<Record<PriceIndicatorKey, Series>> = {
    bb_lower: computed.bb?.lower,
    bb_mid: computed.bb?.mid,
    bb_upper: computed.bb?.upper,
    sma20: ribbonById.get("sma20"),
    ema21: ribbonById.get("ema21"),
    sma30: ribbonById.get("sma30"),
    sma50: ribbonById.get("sma50"),
    sma200,
    avwap: av?.vwap,
    avwap_lower1: av?.lower1,
    avwap_lower2: av?.lower2,
    avwap_upper1: av?.upper1,
    avwap_upper2: av?.upper2,
    donchian_lower: computed.donch?.lower,
    donchian_upper: computed.donch?.upper,
    atr_stop: computed.ats?.stop,
  };

  const smc = analyzeSmc(bars);
  const smcEvents: SmcEventRecord[] = [
    ...smc.structure.map((s) => ({
      event: (s.type === "CHoCH" ? "choch" : "bos") as "choch" | "bos",
      direction: s.dir,
      index: s.index,
      level: s.level,
      confirmed: s.index <= lastClosedIndex,
    })),
    ...smc.sweeps.map((sw) => ({
      event: "sweep" as const,
      direction: sw.dir,
      index: sw.index,
      level: sw.level,
      confirmed: sw.index <= lastClosedIndex,
    })),
  ];

  const rsiDivergences: RsiDivergenceRecord[] = (computed.rsi?.divergences ?? []).map((d) => ({
    direction: d.kind,
    fromIndex: d.fromIndex,
    toIndex: d.toIndex,
    confirmedIndex: d.confirmedIndex,
  }));

  let dailyRisk = input.dailyRisk;
  if (!dailyRisk && (timeframe === "1D" || timeframe === "intraday")) {
    const riskIdx = timeframe === "intraday" ? liveIndex : lastClosedIndex >= 0 ? lastClosedIndex : liveIndex;
    const riskBars = riskIdx >= 0 ? bars.slice(0, riskIdx + 1) : [];
    const hud = riskBars.length ? riskHud(riskBars, null, computed.volreg ?? null) : null;
    dailyRisk = {
      atr_1d: round2(hud?.atr?.abs ?? latestAt(computed.atr?.abs, riskIdx)),
      yz_percentile: round2(hud?.vol?.percentile ?? latestAt(computed.volreg?.pct, riskIdx)),
      coinbase_premium: round2(latestAt(computed.prem, riskIdx)),
      cvd_delta: round2(latestAt(cvdDailyDelta, riskIdx)),
      rvol: round2(latestAt(computed.rvol, riskIdx)),
      sma200_1d: round2(latestAt(sma200, riskIdx)),
      rsi_1d: round2(latestAt(computed.rsi?.rsi, riskIdx)),
      ext_z_1d: round2(latestAt(computed.shext?.extZ, riskIdx)),
      tsmom_trend_z_1d: round2(latestAt(computed.tsmom?.trendZ, riskIdx)),
      cvd_1d: round2(latestAt(computed.cvd?.values, riskIdx)),
    };
  }

  // If intraday runs with an explicit livePrice, refresh the live slot of close and Mayer multiple.
  if (timeframe === "intraday" && ok(input.livePrice) && liveIndex >= 0) {
    const liveCloseSeries = [...closes];
    liveCloseSeries[liveIndex] = input.livePrice;
    metrics.close = liveCloseSeries;
    const s200 = dailyRisk?.sma200_1d ?? latestAt(sma200, liveIndex);
    if (ok(s200) && s200 > 0) {
      const liveMayer = [...mayer];
      liveMayer[liveIndex] = input.livePrice / s200;
      metrics.mayer_multiple = liveMayer;
    }
  }

  return {
    symbol,
    timeframe,
    bars,
    lastBarClosed,
    lastClosedIndex,
    liveIndex,
    livePrice: input.livePrice ?? (lastBar ? lastBar.c : null),
    metrics,
    priceIndicators,
    crashRebound: computed.tail?.bearReboundPrecondition ?? Array(bars.length).fill(null),
    smcEvents,
    rsiDivergences,
    dailyRisk,
  };
}

/** Build the structured risk snapshot embedded in every alert message card. */
export function buildMetricsSnapshot(ctx: AlertSeriesContext, evalIndex: number, isProvisional: boolean): MetricsSnapshot {
  const bar = evalIndex >= 0 && evalIndex < ctx.bars.length ? (ctx.bars[evalIndex] as Bar) : null;
  const price = isProvisional && ok(ctx.livePrice) ? round2(ctx.livePrice) : round2(bar?.c ?? latestAt(ctx.metrics.close, evalIndex));
  const atr1d = round2(ctx.dailyRisk?.atr_1d ?? (ctx.timeframe === "1D" ? latestAt(ctx.metrics.atr_abs, evalIndex) : null));
  const stop15 = ok(price) && ok(atr1d) ? round2(price - 1.5 * atr1d) : null;
  const yzPct = round2(latestAt(ctx.metrics.yz_percentile, evalIndex) ?? ctx.dailyRisk?.yz_percentile ?? null);
  const prem = round2(latestAt(ctx.metrics.coinbase_premium, evalIndex) ?? ctx.dailyRisk?.coinbase_premium ?? null);
  const cvdDelta = round2(latestAt(ctx.metrics.cvd_daily_delta, evalIndex) ?? ctx.dailyRisk?.cvd_delta ?? null);
  const rvolVal = round2(latestAt(ctx.metrics.rvol, evalIndex) ?? ctx.dailyRisk?.rvol ?? null);
  const rsiVal = round2(latestAt(ctx.metrics.rsi, evalIndex) ?? ctx.dailyRisk?.rsi_1d ?? null);
  const mayerVal = round2(latestAt(ctx.metrics.mayer_multiple, evalIndex) ?? (ok(price) && ok(ctx.dailyRisk?.sma200_1d) && (ctx.dailyRisk?.sma200_1d ?? 0) > 0 ? price / (ctx.dailyRisk?.sma200_1d as number) : null));
  const extZ = round2(latestAt(ctx.metrics.ext_z, evalIndex) ?? ctx.dailyRisk?.ext_z_1d ?? null);
  const tsmomZ = round2(latestAt(ctx.metrics.tsmom_trend_z, evalIndex) ?? ctx.dailyRisk?.tsmom_trend_z_1d ?? null);
  const cvdVal = round2(latestAt(ctx.metrics.cvd, evalIndex) ?? ctx.dailyRisk?.cvd_1d ?? null);

  return {
    price,
    atr_1d: atr1d,
    stop_1_5x_atr: stop15,
    yz_percentile: yzPct,
    coinbase_premium: prem,
    cvd_delta: cvdDelta,
    rvol: rvolVal,
    rsi: rsiVal,
    mayer_multiple: mayerVal,
    ext_z: extZ,
    tsmom_trend_z: tsmomZ,
    cvd: cvdVal,
  };
}

function collectChartIndicators(node: ConditionNode, out: Set<IndicatorId>): void {
  if (node.type === "and" || node.type === "or") {
    for (const c of node.conditions) collectChartIndicators(c, out);
    return;
  }
  if (node.type === "smc_event") {
    out.add(node.event === "sweep" ? "smc_sweep" : "smc_bos");
    return;
  }
  if (node.type === "rsi_divergence") {
    out.add("rsi");
    return;
  }
  if (node.type === "crash_rebound") {
    out.add("tail");
    return;
  }
  if (node.type === "close_vs_indicator") {
    const ind = node.indicator;
    if (ind.startsWith("bb_")) out.add("bb");
    else if (ind.startsWith("donchian_")) out.add("donch");
    else if (ind.startsWith("avwap")) out.add("avwap");
    else if (ind === "atr_stop") out.add("ats");
    else out.add(ind as IndicatorId);
    return;
  }
  if (node.type === "metric_compare") {
    const m = node.metric;
    if (m === "rsi" || m === "rsi_ma") out.add("rsi");
    else if (m === "rvol") out.add("rvol");
    else if (m === "cvd" || m === "cvd_daily_delta") out.add("cvd");
    else if (m === "coinbase_premium") out.add("prem");
    else if (m === "tsmom_trend_z" || m === "tsmom_weight") out.add("tsmom");
    else if (m === "ext_z") out.add("shext");
    else if (m === "yz_percentile" || m === "yz_annual_pct") out.add("volreg");
    else if (m === "amihud_z" || m === "abnormal_vol_eta") out.add("advol");
    else if (m === "mayer_multiple") out.add("sma200");
    else if (m === "drawdown_pct" || m === "ulcer_index") out.add("tail");
    else if (m === "atr_abs" || m === "atr_pct") out.add("atr");
    else if (m.startsWith("bb_")) out.add("bb");
    else if (m.startsWith("donchian_")) out.add("donch");
    else if (m.startsWith("avwap")) out.add("avwap");
    else if (m === "sma20" || m === "ema21" || m === "sma30" || m === "sma50" || m === "sma200") out.add(m);
  }
}

/** Internal `/graficos/[symbol]?...` route pre-configured with timeframe and relevant indicators. */
export function buildTargetUrl(rule: Pick<AlertRule, "symbol" | "timeframe" | "condition_tree">): string {
  const base = defaultChartState(rule.symbol);
  const inds = new Set<IndicatorId>(["hud"]);
  collectChartIndicators(rule.condition_tree, inds);
  if (inds.size === 1) {
    inds.add("ema21");
    inds.add("sma50");
    inds.add("sma200");
  }
  const chartTf = alertTimeframeToChartTf(rule.timeframe);
  const state: ChartState = {
    ...base,
    tf: chartTf,
    scale: chartTf === "1w" || chartTf === "1M" ? "log" : "lin",
    ind: [...inds],
    cvd: inds.has("cvd") ? "continuous" : base.cvd,
  };
  const qs = serializeChartState(state, rule.symbol);
  const path = `/graficos/${encodeURIComponent(rule.symbol)}`;
  return qs ? `${path}?${qs}` : path;
}
