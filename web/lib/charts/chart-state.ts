import type { CvdReset } from "./indicators/panes";
import { isMacroSymbol } from "./macro";
import type { RefreshMode } from "./refresh";
import { type Benchmark, BENCHMARKS, defaultBenchmark, isBenchmark, symbolKind } from "./symbols";
import { ALL_TFS, CRYPTO_TFS, isIntraday, isTf, type Tf } from "./timeframes";

// Chart state that lives in the URL (`searchParams`, ADR-0018): no global state library. Pure and symmetric:
// `parseChartState(serializeChartState(s)) = s`. Unknown or unavailable values fall back to the defaults, never throw.
//
// EVERY indicator and canvas layer is an id of the single `ind` list, so the "Indicadores" menu can switch any of them on or off at any time.
// Presets only replace that list as a quick starting point; they never lock anything.

export const OVERLAY_IDS = ["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb", "bb", "gc", "ats", "lrb", "donch"] as const;
export const CANVAS_IDS = ["avwap", "avb1", "avb2", "vp", "smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep", "sig", "hud", "qsig"] as const;
export const PANE_IDS = ["cvd", "rvol", "rs", "prem", "sqz", "wt", "rsi", "atr", "volreg", "ovid", "advol", "arm", "tsmom", "isr", "shext", "bres", "tail", "cipb", "cipbh"] as const;
export type IndicatorId = (typeof OVERLAY_IDS)[number] | (typeof CANVAS_IDS)[number] | (typeof PANE_IDS)[number];
export const ALL_INDICATORS: readonly IndicatorId[] = [...OVERLAY_IDS, ...CANVAS_IDS, ...PANE_IDS];

export const INDICATOR_LABEL: Record<IndicatorId, string> = {
  sma20: "SMA 20",
  ema21: "EMA 21",
  sma30: "SMA 30",
  sma50: "SMA 50",
  sma200: "SMA 200",
  bmsb: "Banda de soporte (SMA20/EMA21)",
  bb: "Bandas de Bollinger (20, 2)",
  gc: "Gaussian Channel (144)",
  ats: "ATR Trailing Stop",
  lrb: "Regresión logarítmica (descriptiva)",
  avwap: "Anchored VWAP",
  avb1: "Bandas ±1σ",
  avb2: "Bandas ±2σ",
  vp: "Volume Profile",
  smc_bos: "BOS / CHoCH",
  smc_strong: "Strong High / Weak Low",
  smc_fvg: "Fair Value Gaps (sin mitigar)",
  smc_ob: "Order Blocks recientes",
  smc_sweep: "Liquidity Sweeps",
  sig: "Señales Radar",
  hud: "HUD de riesgo",
  qsig: "Señal cuantitativa (1W/1D · solo visual)",
  cvd: "CVD",
  rvol: "RVOL (20)",
  rs: "Fuerza relativa Mansfield",
  prem: "Coinbase Premium",
  sqz: "Squeeze Momentum",
  wt: "WaveTrend + Money Flow",
  rsi: "RSI (14) y divergencias",
  atr: "ATR (14)",
  donch: "Donchian + proximidad a máximos",
  volreg: "Volatilidad de rango (YZ / GK) + percentil",
  ovid: "Overnight vs. intradía",
  advol: "Volumen anormal + Amihud",
  arm: "Spread Abdi-Ranaldo (AR_M)",
  tsmom: "TSMOM escalado por volatilidad",
  isr: "Régimen de sesión intradía",
  shext: "Extensión de corto plazo (vol. rezagada)",
  bres: "Beta, IVOL y momento residual",
  tail: "Tail risk: MAX(5), drawdown y Ulcer",
  cipb: "VuManChu Cipher B + Divergencias",
  cipbh: "Divergencias ocultas (Cipher B)",
};

/** Tooltip of the Cipher B panel: what it is, what the divergences mean and that it never feeds the quantitative engine. */
export const CIPHER_B_NOTE =
  "Compuesto heurístico visual (WaveTrend 9/12/3 + onda de flujo RSI+MFI + divergencias sobre WT2), independiente del motor cuantitativo y de «Señal cuantitativa»: no genera señales ni órdenes. Los puntos son cruces WT1/WT2 (destacados con WT2 en ±53). Las divergencias usan pivotes confirmados 3 barras después (k = 3): aparecen con ese retardo y nunca se repintan.";

/** Short notes shown next to a menu entry (tooltip). */
export const INDICATOR_NOTE: Partial<Record<IndicatorId, string>> = {
  cvd: "En acciones es una aproximación heurística intravela sobre barras de tiempo (no es order flow L2). Para liquidez y flujo en renta variable mira «Volumen anormal + Amihud». En cripto usa el volumen agresor real de Binance.",
  donch: "Canal de las N barras previas (sin la barra actual) y ratio cierre / máximo de N barras. N = 252 en 1D y 52 en 1W (acciones), 20 en cripto.",
  volreg: "Yang-Zhang en 1D o superior; Garman-Klass en intradía. Anualizada, con su percentil móvil (hasta 252 barras).",
  ovid: "Solo acciones en 1D / 1W: retorno overnight (cierre→apertura) frente a intradía (apertura→cierre).",
  advol: "Innovación logarítmica del volumen monetario (cierre × volumen) frente a las 5 barras previas, y Amihud ILLIQ (21) con su z-score.",
  arm: "Spread efectivo estimado con rangos (Abdi-Ranaldo, versión consistente). Termómetro relativo de tensión de liquidez, en puntos básicos.",
  tsmom: "1D y 1W en acciones/ETF (solo 1D en cripto). Retorno del horizonte entre su volatilidad (EWMA de Finch en 1D, Yang-Zhang de 20 semanas en 1W). En renta variable el peso descriptivo es long-only en [0, 1] (σ objetivo 15 % ETF / 35 % acción), no una orden.",
  isr: "Solo acciones en 5m / 15m, solo horario regular (09:30–16:00 ET). Índices: continuación; acciones: reversión del cierre.",
  qsig: "Solo acciones y ETF en 1D / 1W. Capa técnica descriptiva y point-in-time (long-only): marcadores de Compra, Acumular, Reducir, Salida y Veto y una tarjeta con el régimen semanal. No son órdenes ni forman parte de la estrategia del pipeline; es independiente de «Señales Radar».",
  shext: "Solo 1D / 1W. Compara el rendimiento de las últimas k barras (5 en 1D, 4 en 1W) entre la volatilidad de una ventana anterior y sin solape (20 / 12 barras). Positivo = retroceso; negativo = sobreextensión alcista.",
  bres: "Solo acciones en 1D / 1W. Regresión móvil frente al benchmark elegido (el mismo que el RS de Mansfield): beta, volatilidad idiosincrática (IVOL, con su ratio corto/largo) y momento residual.",
  cipb: CIPHER_B_NOTE,
  cipbh: "Añade al panel Cipher B las divergencias ocultas (precio y WT2 divergen en sentido contrario a las regulares). Desactivadas por defecto: son más ruidosas.",
  tail: "Solo 1D / 1W. MAX(5): media de los 5 mayores retornos diarios de 63 barras (3 de 26 en 1W), con su percentil; drawdown desde máximos, Ulcer Index y precondición de rebote tras caída (crash-rebound).",
};

/** Indicators that only make sense on some timeframes: the id stays in the URL, but nothing is drawn (and the menu says why) elsewhere. */
export function notApplicable(id: IndicatorId, kind: "stock" | "crypto", tf: Tf): string | null {
  if (id === "ovid") return kind === "stock" && (tf === "1d" || tf === "1w") ? null : "Solo acciones en 1D / 1W";
  if (id === "isr") return kind === "stock" && (tf === "5m" || tf === "15m") ? null : "Solo acciones en 5m / 15m";
  if (id === "tsmom") return tf === "1d" || (kind === "stock" && tf === "1w") ? null : kind === "stock" ? "Solo en 1D / 1W" : "Solo en 1D";
  if (id === "shext" || id === "tail") return tf === "1d" || tf === "1w" ? null : "Solo en 1D / 1W";
  if (id === "qsig") return kind === "stock" && (tf === "1d" || tf === "1w") ? null : "Solo acciones 1D / 1W";
  if (id === "bres") return kind === "stock" && (tf === "1d" || tf === "1w") ? null : "Solo acciones en 1D / 1W";
  return null;
}

/** The menu: categories -> groups -> ids. A group with `master` has a switch that turns all of its ids on (or off when they all are). */
export type IndicatorGroup = { title: string; master?: boolean; ids: readonly IndicatorId[] };
export type IndicatorCategory = { id: "overlays" | "canvas" | "panes"; title: string; groups: IndicatorGroup[] };
export const INDICATOR_CATEGORIES: IndicatorCategory[] = [
  {
    id: "overlays",
    title: "Overlays",
    groups: [
      { title: "MA Ribbon Pro", master: true, ids: ["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb"] },
      { title: "Bandas y canales", ids: ["bb", "gc", "ats", "lrb", "donch"] },
    ],
  },
  {
    id: "canvas",
    title: "Estructura / Canvas",
    groups: [
      { title: "Anchored VWAP", master: true, ids: ["avwap", "avb1", "avb2"] },
      { title: "Volume Profile", ids: ["vp"] },
      { title: "SMC Lite", master: true, ids: ["smc_bos", "smc_strong", "smc_fvg", "smc_ob"] },
      { title: "Liquidez", ids: ["smc_sweep"] },
      { title: "Contexto", ids: ["sig", "hud", "qsig"] },
    ],
  },
  {
    id: "panes",
    title: "Paneles inferiores",
    groups: [
      { title: "Volumen y flujo", ids: ["rvol", "cvd", "prem"] },
      { title: "Tendencia y momentum", ids: ["rs", "sqz", "wt", "cipb", "cipbh", "rsi"] },
      { title: "Volatilidad", ids: ["atr"] },
      { title: "Cuantitativos (empíricos)", ids: ["volreg", "advol", "arm", "ovid", "tsmom", "isr", "shext", "bres", "tail"] },
    ],
  },
];

export const DEFAULT_INDICATORS: readonly IndicatorId[] = ["sma50", "sma200", "rvol", "rsi"];
export const ATS_MULTIPLIERS = [1.5, 2, 3] as const;
export const CVD_RESETS: readonly CvdReset[] = ["session", "week", "month", "continuous"];
export const CVD_RESET_LABEL: Record<CvdReset, string> = { session: "Sesión", week: "Semana", month: "Mes", continuous: "Continuo" };
export const MAX_ANCHORS = 6;

export type ChartState = {
  tf: Tf;
  scale: "lin" | "log";
  ind: IndicatorId[];
  bench: Benchmark;
  ext: boolean;
  refresh: RefreshMode;
  cvd: CvdReset;
  ats: (typeof ATS_MULTIPLIERS)[number];
  /** Anchored-VWAP anchors: Unix seconds of the anchor bar (independent of the timeframe: the anchor is the first bar at or after it). */
  av: number[];
  /** Volume Profile range: visible range or a fixed range (`vpr` = [from, to] Unix seconds). */
  vpm: "vr" | "fr";
  vpr: [number, number] | null;
  /** Lower-pane height: compact (default) or tall. */
  ph: "c" | "n";
};

/** `prem` needs Coinbase (crypto); `sig`, `ovid`, `isr`, `bres` and `qsig` are stock-only. */
export const isAvailable = (id: IndicatorId, kind: "stock" | "crypto"): boolean => (id === "prem" ? kind === "crypto" : id === "sig" || id === "ovid" || id === "isr" || id === "bres" || id === "qsig" ? kind === "stock" : true);

/** Indices, VIX, yields, futures and the dollar have no volume, no earnings and no Radar signals: the stock-only layers and the volume-based panes are left out for them. */
export const MACRO_UNSUPPORTED: readonly IndicatorId[] = ["qsig", "bres", "sig", "ovid", "isr", "advol", "arm", "cvd", "rvol", "vp"];

/** What is actually drawn: the switched-on ids that exist for this market AND apply to this timeframe (and, for a macro series, to a series without volume). */
export const activeFor = (ind: readonly IndicatorId[], kind: "stock" | "crypto", tf: Tf, symbol?: string): Set<IndicatorId> =>
  new Set(ind.filter((id) => isAvailable(id, kind) && notApplicable(id, kind, tf) === null && !(symbol !== undefined && isMacroSymbol(symbol) && MACRO_UNSUPPORTED.includes(id))));

export function defaultChartState(symbol: string): ChartState {
  const kind = symbolKind(symbol);
  return { tf: "1d", scale: kind === "crypto" ? "log" : "lin", ind: [...DEFAULT_INDICATORS], bench: defaultBenchmark(symbol), ext: false, refresh: "5min", cvd: "session", ats: 2, av: [], vpm: "vr", vpr: null, ph: "c" };
}

type Params = Record<string, string | string[] | undefined> | URLSearchParams;
const read = (p: Params, k: string): string | undefined => {
  if (p instanceof URLSearchParams) return p.get(k) ?? undefined;
  const v = p[k];
  return Array.isArray(v) ? v[0] : v;
};
const ints = (raw: string | undefined): number[] =>
  (raw ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

export function parseChartState(sp: Params, symbol: string): ChartState {
  const d = defaultChartState(symbol);
  const kind = symbolKind(symbol);
  const tfRaw = read(sp, "tf");
  const macro = isMacroSymbol(symbol);
  const tf = isTf(tfRaw) && (kind === "stock" || CRYPTO_TFS.includes(tfRaw)) && !(macro && isIntraday(tfRaw)) ? tfRaw : d.tf; // a macro series has daily candles or longer only
  const indRaw = read(sp, "ind");
  const ind = indRaw === undefined ? d.ind : [...new Set(indRaw.split(",").filter((x): x is IndicatorId => (ALL_INDICATORS as readonly string[]).includes(x) && isAvailable(x as IndicatorId, kind)))];
  const benchRaw = read(sp, "bench");
  const atsN = Number(read(sp, "ats"));
  const cvdRaw = read(sp, "cvd");
  const range = (read(sp, "vpr") ?? "").split("-").map(Number);
  const vpr: [number, number] | null = range.length === 2 && range.every((n) => Number.isInteger(n) && n > 0) && (range[0] as number) < (range[1] as number) ? [range[0] as number, range[1] as number] : null;
  return {
    tf,
    scale: read(sp, "scale") === "log" ? "log" : read(sp, "scale") === "lin" ? "lin" : d.scale,
    ind,
    bench: benchRaw && isBenchmark(benchRaw) && benchRaw !== symbol ? benchRaw : d.bench,
    ext: read(sp, "ext") === "1",
    refresh: read(sp, "ref") === "m" ? "manual" : "5min",
    cvd: CVD_RESETS.includes(cvdRaw as CvdReset) ? (cvdRaw as CvdReset) : d.cvd,
    ats: (ATS_MULTIPLIERS as readonly number[]).includes(atsN) ? (atsN as ChartState["ats"]) : d.ats,
    av: [...new Set(ints(read(sp, "av")))].sort((a, b) => a - b).slice(0, MAX_ANCHORS),
    vpm: read(sp, "vpm") === "fr" && vpr ? "fr" : "vr",
    vpr,
    ph: read(sp, "ph") === "n" ? "n" : "c",
  };
}

/** The URL parameters the chart owns. Everything else in the query string (a page tab, a message) belongs to the page that embeds the chart. */
export const CHART_QUERY_KEYS = ["tf", "scale", "ind", "bench", "ext", "ref", "cvd", "ats", "av", "vpm", "vpr", "ph"] as const;

/** `currentSearch` (with or without `?`) with the chart's own parameters replaced by `chartQs` and every other parameter kept, so a chart embedded in a page never loses that page's state. */
export function mergeChartQuery(currentSearch: string, chartQs: string): string {
  const q = new URLSearchParams(currentSearch.replace(/^\?/, ""));
  for (const k of CHART_QUERY_KEYS) q.delete(k);
  for (const [k, v] of new URLSearchParams(chartQs)) q.append(k, v);
  return q.toString();
}

/** Query string with only what differs from the defaults (`ind=` empty = the "Limpio" preset). */
export function serializeChartState(s: ChartState, symbol: string): string {
  const d = defaultChartState(symbol);
  const q = new URLSearchParams();
  if (s.tf !== d.tf) q.set("tf", s.tf);
  if (s.scale !== d.scale) q.set("scale", s.scale);
  if (s.ind.join(",") !== d.ind.join(",")) q.set("ind", s.ind.join(","));
  if (s.bench !== d.bench) q.set("bench", s.bench);
  if (s.ext) q.set("ext", "1");
  if (s.refresh === "manual") q.set("ref", "m");
  if (s.cvd !== d.cvd) q.set("cvd", s.cvd);
  if (s.ats !== d.ats) q.set("ats", String(s.ats));
  if (s.av.length) q.set("av", s.av.join(","));
  if (s.vpm === "fr" && s.vpr) q.set("vpm", "fr");
  if (s.vpr) q.set("vpr", `${s.vpr[0]}-${s.vpr[1]}`);
  if (s.ph === "n") q.set("ph", "n");
  return q.toString();
}

export const TF_OPTIONS = (kind: "stock" | "crypto", symbol?: string): readonly Tf[] => (kind === "crypto" ? CRYPTO_TFS : symbol !== undefined && isMacroSymbol(symbol) ? ALL_TFS.filter((t) => !isIntraday(t)) : ALL_TFS);
export const BENCHMARK_OPTIONS = (symbol: string): Benchmark[] => BENCHMARKS.filter((b) => b !== symbol);

/** Query string to open `to` keeping what still makes sense from the state of `from` (indicators that do not exist on the target are dropped; defaults follow the target asset). */
export function carryState(s: ChartState, from: string, to: string): string {
  return serializeChartState(parseChartState(new URLSearchParams(serializeChartState(s, from)), to), to);
}

/** Switch one id on or off (order of the others preserved). */
export const toggleIndicator = (ind: readonly IndicatorId[], id: IndicatorId): IndicatorId[] => (ind.includes(id) ? ind.filter((x) => x !== id) : [...ind, id]);

/** Group master switch: turns every available id of the group on, or all off when they already were all on. */
export function toggleGroup(ind: readonly IndicatorId[], ids: readonly IndicatorId[], kind: "stock" | "crypto"): IndicatorId[] {
  const usable = ids.filter((id) => isAvailable(id, kind));
  const allOn = usable.length > 0 && usable.every((id) => ind.includes(id));
  return allOn ? ind.filter((x) => !usable.includes(x)) : [...ind, ...usable.filter((id) => !ind.includes(id))];
}
