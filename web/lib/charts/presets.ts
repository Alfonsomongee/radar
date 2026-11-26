import { type ChartState, type IndicatorId, isAvailable } from "./chart-state";
import { isIndexEtf } from "./indicators/quant-common";
import type { Benchmark } from "./symbols";
import { symbolKind } from "./symbols";
import { CRYPTO_TFS, type Tf } from "./timeframes";

// One-click presets (ADR-0018). They are only a quick STARTING POINT: applying one REPLACES the indicator list (so nothing is left over from the
// previous state) and may set the timeframe, scale and benchmark, but every indicator can still be switched on or off afterwards. They never lock anything.

export type PresetId = "macro" | "exec" | "btc" | "intraday" | "quant" | "q1w" | "q1d" | "clean";
export type Preset = { id: PresetId; label: string; kind: "stock" | "crypto" | "both"; description: string };

export const PRESETS: Preset[] = [
  { id: "macro", label: "Acciones · Macro (1W)", kind: "stock", description: "Semanal: MA Ribbon, fuerza relativa frente a SMH y Volume Profile del rango visible" },
  { id: "exec", label: "Acciones · Ejecución (1D/4H)", kind: "stock", description: "SMC, Liquidity Sweeps, Anchored VWAP, CVD, Squeeze, ATR y HUD de riesgo" },
  { id: "btc", label: "BTC · Ciclo (3M/1M/1W)", kind: "crypto", description: "Escala log, MA Ribbon 20/21/50/200, Gaussian Channel, WaveTrend + Money Flow y Coinbase Premium" },
  { id: "intraday", label: "Intradía (5m/15m)", kind: "stock", description: "Volume Profile, RVOL, CVD, ATR, HUD de riesgo y medias 20/21" },
  { id: "quant", label: "Cuantitativo (Empírico)", kind: "both", description: "Diario con indicadores ortogonales de la literatura: SMA 200, Donchian, volatilidad YZ/GK, volumen anormal + Amihud y overnight vs. intradía (solo acciones)" },
  { id: "q1w", label: "Cuantitativo · 1W", kind: "stock", description: "Semanal: MA Ribbon 21/30/50, TSMOM 1W, Yang-Zhang, momento residual frente al benchmark (acciones) o volumen anormal + Amihud (ETF) y señal cuantitativa" },
  { id: "q1d", label: "Cuantitativo · 1D", kind: "stock", description: "Diario: MA Ribbon 20/21/50/200, ATR Trailing Stop, extensión de corto plazo, volumen anormal + Amihud, tail risk (acciones) o Yang-Zhang (ETF) y señal cuantitativa" },
  { id: "clean", label: "Limpio", kind: "both", description: "Solo velas: apaga todos los indicadores y capas" },
];

export const presetsFor = (kind: "stock" | "crypto"): Preset[] => PRESETS.filter((p) => p.kind === "both" || p.kind === kind);

const keepIf = (current: Tf, allowed: readonly Tf[], fallback: Tf): Tf => (allowed.includes(current) ? current : fallback);

/** The changes a preset makes to the state. `server` = the timeframe changed on a stock, so fresh data is needed from the server. */
export function applyPreset(id: PresetId, s: ChartState, symbol: string): { patch: Partial<ChartState>; server: boolean } {
  const kind = symbolKind(symbol);
  const sel = (ids: IndicatorId[]) => ids.filter((x) => isAvailable(x, kind));
  let patch: Partial<ChartState>;
  switch (id) {
    case "macro": {
      const bench: Benchmark = symbol === "SMH" ? "SPY" : "SMH";
      patch = { tf: "1w", bench, vpm: "vr", ind: sel(["sma20", "ema21", "sma30", "sma50", "sma200", "rs", "vp"]) };
      break;
    }
    case "exec":
      patch = { tf: keepIf(s.tf, ["1d", "4h"], "1d"), ind: sel(["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep", "avwap", "avb1", "cvd", "sqz", "atr", "hud"]) };
      break;
    case "btc":
      patch = { tf: keepIf(s.tf, ["3M", "1M", "1w"], "1w"), scale: "log", ind: sel(["sma20", "ema21", "sma50", "sma200", "gc", "wt", "prem"]) };
      break;
    case "intraday":
      patch = { tf: keepIf(s.tf, ["5m", "15m"], "5m"), vpm: "vr", ind: sel(["sma20", "ema21", "vp", "rvol", "cvd", "atr", "hud"]) };
      break;
    case "quant":
      patch = { tf: "1d", ind: sel(["sma200", "donch", "volreg", "advol", "ovid"]) };
      break;
    case "q1w":
      patch = { tf: "1w", ind: sel(["ema21", "sma30", "sma50", "tsmom", "volreg", isIndexEtf(symbol) ? "advol" : "bres", "qsig"]) };
      break;
    case "q1d":
      patch = { tf: "1d", ind: sel(["sma20", "ema21", "sma50", "sma200", "ats", "shext", "advol", isIndexEtf(symbol) ? "volreg" : "tail", "qsig"]) };
      break;
    default:
      patch = { ind: [] };
  }
  // A crypto symbol never leaves crypto mode: only crypto timeframes, and the log scale unless the preset says otherwise.
  if (kind === "crypto") {
    if (patch.tf !== undefined && !CRYPTO_TFS.includes(patch.tf)) patch = { ...patch, tf: CRYPTO_TFS.includes(s.tf) ? s.tf : "1d" };
    patch = { ...patch, scale: patch.scale ?? "log" };
  }
  return { patch, server: kind === "stock" && patch.tf !== undefined && patch.tf !== s.tf };
}
