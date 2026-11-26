import { aggregateWeekly } from "../aggregate";
import type { OverlayMarker } from "../markers";
import type { Tf } from "../timeframes";
import type { Bar } from "../types";
import { assetProfileOf, evaluateSignalSeries } from "./equitySignalEngine";
import { radarActiveFn } from "./radar";
import { type AlignedBar, type AlignedAction, alignTopDown1Wto1D, type RadarConfluence, type WeeklyRegime } from "./topDownAlignment";
import type { AssetProfile, EquitySignalState, SignalBar, SignalTimeframe, SignalVetoFlag } from "./types";

// Visual layer of the equity signal engine (block D2 of ADR-0018): chart markers and the compact HUD card. Pure. It is a descriptive, point-in-time technical layer:
// not orders, not part of the pipeline's strategy, and independent of "Señales Radar" (which is only read as context).

export type SignalAction = "Compra" | "Acumular" | "Reducir" | "Salida" | "Veto";
export type SignalMarker = { time: number; action: SignalAction };

export type SignalLayer = {
  tf: SignalTimeframe;
  profile: AssetProfile;
  /** The engine on the chart's own timeframe. */
  series: SignalBar[];
  /** 1D only: the weekly engine and the alignment of every daily bar with the last closed week. */
  weekly: SignalBar[] | null;
  aligned: AlignedBar[] | null;
  /** Relevant action of each bar (null = nothing to mark). */
  actions: (SignalAction | null)[];
  markers: SignalMarker[];
};

export const STATE_LABEL: Record<EquitySignalState, string> = { BUY_TREND: "Compra tendencial", ACCUMULATE: "Acumular", HOLD: "Mantener", TRIM: "Reducir", RISK_OFF: "Fuera (riesgo)", WAIT_VETO: "Espera por veto" };
export const ALIGNED_LABEL: Record<AlignedAction, string> = {
  STAY_CASH_WAIT: "Seguir en liquidez",
  EXIT_TO_CASH: "Salir a liquidez",
  HOLD_OR_WAIT: "Mantener o esperar",
  ACCUMULATE_REDUCED: "Acumular (reducido)",
  EXECUTE_FULL_ENTRY: "Entrada completa",
  EXECUTE_SCALED_ENTRY: "Entrada escalada (75 %)",
  PARTIAL_TRIM: "Reducción parcial",
  EXIT_POSITION: "Salir de la posición",
  HOLD: "Mantener",
  WAIT_VETO: "Espera por veto",
};
export const REGIME_LABEL: Record<WeeklyRegime, string> = { ACTIVE: "Alcista activo", REDUCED: "Reducido", BLOCKED: "Bloqueado (sin compras)", UNKNOWN: "Sin historial semanal" };
export const VETO_LABEL: Record<SignalVetoFlag, string> = {
  VOL_EXTREME: "Volatilidad extrema",
  LIQUIDITY_STRESS: "Estrés de liquidez",
  MICROSTRUCTURE_TUG: "Microestructura (tug / gap-fade)",
  CRASH_REBOUND: "Rebote tras caída",
  LOTTERY_OVERHEATED: "Lotería sobrecalentada",
  IDIO_VOL_SPIKE: "Pico de volatilidad idiosincrática",
  TURNOVER_EXTREME: "Rotación extrema",
  HIGH_TURNOVER_SELLOFF: "Rotación alta en caída",
  HIGH_TURNOVER_DISTRIBUTION: "Rotación alta con distribución",
  WEEKLY_BEAR_VETO: "Veto semanal bajista",
};
export const RADAR_LABEL: Record<RadarConfluence, string> = { ACTIVE_BULL: "Señal Radar activa", NONE: "Sin señal Radar activa", UNAVAILABLE: "—" };
export const PROFILE_LABEL: Record<AssetProfile, string> = { INDEX_ETF: "ETF de índice", SINGLE_STOCK: "Acción individual" };
export const MARKER_LEGEND: { action: SignalAction; text: string }[] = [
  { action: "Compra", text: "▲ Compra" },
  { action: "Acumular", text: "▲ Acumular" },
  { action: "Reducir", text: "▼ Reducir" },
  { action: "Salida", text: "✕ Salida" },
  { action: "Veto", text: "● Veto" },
];
export const SIGNAL_DISCLAIMER = "Capa técnica descriptiva y point-in-time (solo lectura): no son órdenes ni forman parte de la estrategia del pipeline ni de las señales del Radar. Se reconstruye sobre las barras cargadas.";

const toTimeframe = (tf: Tf): SignalTimeframe | null => (tf === "1d" ? "1D" : tf === "1w" ? "1W" : null);

/** Marker action of a weekly (or standalone) bar: BUY -> Compra, ACCUMULATE -> Acumular, TRIM -> Reducir, an exit of an open position -> Salida, WAIT_VETO -> Veto. */
export function weeklyActions(series: readonly SignalBar[]): (SignalAction | null)[] {
  return series.map((b) => {
    if (!b.ready) return null;
    switch (b.state) {
      case "BUY_TREND":
        return "Compra";
      case "ACCUMULATE":
        return "Acumular";
      case "TRIM":
        return "Reducir";
      case "RISK_OFF":
        return b.prevPositionMode !== "FLAT" ? "Salida" : null;
      case "WAIT_VETO":
        return "Veto";
      default:
        return null;
    }
  });
}

/** Marker action of a daily bar after the weekly alignment: what the aligned action asks for, with a "Veto" where the weekly regime held back a daily entry. */
export function dailyActions(aligned: readonly AlignedBar[]): (SignalAction | null)[] {
  return aligned.map((a) => {
    switch (a.action) {
      case "EXECUTE_FULL_ENTRY":
      case "EXECUTE_SCALED_ENTRY":
        return a.dailyState === "ACCUMULATE" ? "Acumular" : "Compra";
      case "ACCUMULATE_REDUCED":
        return "Acumular";
      case "PARTIAL_TRIM":
        return "Reducir";
      case "EXIT_POSITION":
      case "EXIT_TO_CASH":
        return "Salida";
      case "WAIT_VETO":
        return "Veto";
      case "STAY_CASH_WAIT":
      case "HOLD_OR_WAIT":
        return a.dailyState === "BUY_TREND" || a.dailyState === "ACCUMULATE" ? "Veto" : null;
      default:
        return null;
    }
  });
}

/** A marker only where the relevant action CHANGES: a run of the same action is marked once. */
export function markersFromActions(times: readonly number[], actions: readonly (SignalAction | null)[]): SignalMarker[] {
  const out: SignalMarker[] = [];
  actions.forEach((a, i) => {
    if (a !== null && a !== actions[i - 1]) out.push({ time: times[i] as number, action: a });
  });
  return out;
}

/** Computes the layer for a stock chart on 1D or 1W (null elsewhere). `bench` = benchmark bars of the chart's timeframe; `radar` = the read-only Radar markers. */
export function computeSignalLayer(input: { bars: Bar[]; bench: Bar[] | null; tf: Tf; symbol: string; radar: readonly OverlayMarker[] }): SignalLayer | null {
  const tf = toTimeframe(input.tf);
  if (!tf || input.bars.length === 0) return null;
  const profile = assetProfileOf(input.symbol);
  const series = evaluateSignalSeries({ bars: input.bars, bench: input.bench, tf, profile });
  const times = input.bars.map((b) => b.t);
  if (tf === "1W") {
    const actions = weeklyActions(series);
    return { tf, profile, series, weekly: null, aligned: null, actions, markers: markersFromActions(times, actions) };
  }
  const weeklyBars = aggregateWeekly(input.bars);
  const weekly = evaluateSignalSeries({ bars: weeklyBars, bench: input.bench ? aggregateWeekly(input.bench) : null, tf: "1W", profile });
  const aligned = alignTopDown1Wto1D({ dailyBars: input.bars, daily: series, weeklyBars, weekly, profile, radarActive: profile === "SINGLE_STOCK" ? radarActiveFn(input.radar) : null });
  const actions = dailyActions(aligned);
  return { tf, profile, series, weekly, aligned, actions, markers: markersFromActions(times, actions) };
}

export type SignalCardData = {
  tf: SignalTimeframe;
  profileLabel: string;
  /** 1D only. */
  regime1w: { label: string; state: string | null; refDate: string | null } | null;
  state: string;
  action: string | null;
  /** Indicative weight as a percentage of the volatility budget, 0-100. */
  weightPct: number;
  stop: number | null;
  vetos: string[];
  radar: string | null;
  /** 1D: the weekly reference is always the last CLOSED week. */
  note: string | null;
  ready: boolean;
};

const ddmmyyyy = (time: number) => {
  const [y, m, d] = new Date(time * 1000).toISOString().slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};

/** The HUD card for bar `idx`. */
export function signalCard(layer: SignalLayer, idx: number): SignalCardData | null {
  const bar = layer.series[idx];
  if (!bar) return null;
  const a = layer.aligned?.[idx] ?? null;
  const stock = layer.profile === "SINGLE_STOCK";
  return {
    tf: layer.tf,
    profileLabel: PROFILE_LABEL[layer.profile],
    regime1w: a ? { label: REGIME_LABEL[a.regime], state: a.weeklyState ? STATE_LABEL[a.weeklyState] : null, refDate: a.weeklyRefTime === null ? null : ddmmyyyy(a.weeklyRefTime) } : null,
    state: bar.ready ? STATE_LABEL[bar.state] : "Calentando indicadores",
    action: a && bar.ready ? ALIGNED_LABEL[a.action] : null,
    weightPct: Math.round((a ? a.weight : bar.indicativeWeight) * 100),
    stop: bar.trailingStop,
    vetos: (a ? a.vetos : bar.vetos).map((v) => VETO_LABEL[v]),
    radar: a && stock ? RADAR_LABEL[a.radar] : null,
    note: a ? "La referencia semanal es siempre la última semana cerrada: la semana en curso no se usa." : null,
    ready: bar.ready,
  };
}
