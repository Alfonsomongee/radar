"use client";

import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type LineData,
  LineType,
  type LogicalRange,
  PriceScaleMode,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from "lightweight-charts";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WatchItem } from "@/lib/charts/categories";
import { activeFor, type ChartState, defaultChartState, type IndicatorId, MAX_ANCHORS, mergeChartQuery, serializeChartState } from "@/lib/charts/chart-state";
import { type Computed, computeIndicators } from "@/lib/charts/compute";
import { coinbaseForTf } from "@/lib/charts/crypto";
import { crosshairLabel, tickLabel } from "@/lib/charts/format-time";
import { riskHud } from "@/lib/charts/hud";
import type { ChartLevel } from "@/lib/charts/levels";
import { rvolLevel, volRegime } from "@/lib/charts/indicators";
import { anchorIndexFor } from "@/lib/charts/indicators/avwap";
import { type VolumeProfile, volumeProfile } from "@/lib/charts/indicators/volume-profile";
import { type Layers, computeLayers } from "@/lib/charts/layers";
import { type OverlayMarker, snapToBar } from "@/lib/charts/markers";
import { buildReadouts, type Readout } from "@/lib/charts/readouts";
import { smcShapes } from "@/lib/charts/shapes";
import { assetProfileOf } from "@/lib/charts/signals/equitySignalEngine";
import { computeSignalLayer, type SignalAction, type SignalMarker, signalCard } from "@/lib/charts/signals/layer";
import type { CryptoSymbol } from "@/lib/charts/symbols";
import { isIntraday, TF_LABEL, type Tf, viewBars } from "@/lib/charts/timeframes";
import type { Bar } from "@/lib/charts/types";
import { num } from "@/lib/format";
import { chartColor, chartPalette, isDark } from "@/lib/theme";
import {
  buildCaptureLegend,
  buildCaptureOverlayLabels,
  type CaptureConfigInput,
  type CaptureStateInternal,
  type CaptureVisibleRangeResolved,
  computeVisibleLogicalWindow,
  HUD_POS_CLASS,
} from "./capture-support";
import { ChartToolbar, type Patch } from "./chart-toolbar";
import { attachDrawingsLayer } from "./drawings-layer";
import { DrawingOverlay, DrawingRail } from "./drawing-rail";
import { type Tool, useDrawings } from "./use-drawings";
import { WatchlistPanel } from "./watchlist-panel";
import { LayerControls } from "./layer-controls";
import { BandFillPrimitive } from "./primitives/band-fill";
import { CaptureLineLabelsPrimitive } from "./primitives/capture-labels";
import { DivergenceLinesPrimitive } from "./primitives/divergence-lines";
import { ShapesPrimitive } from "./primitives/shapes";
import { VolumeProfilePrimitive } from "./primitives/volume-profile";
import { RiskHudPanel } from "./risk-hud";
import { SignalCard } from "./signal-card";
import { SourceBadge } from "./source-badge";
import { useBenchmark } from "./use-benchmark";
import { useCryptoFeed } from "./use-crypto-feed";
import { type FeedMeta, useStockFeed } from "./use-stock-feed";

type Props = {
  symbol: string;
  name: string;
  kind: "stock" | "crypto";
  initialState: ChartState;
  initial: { base: Bar[]; meta: FeedMeta } | null;
  markers: OverlayMarker[];
  watchlist: WatchItem[];
  /** Embedded in another page (ticker, regime...): no watchlist panel or symbol picker, and the page's own URL parameters are preserved. */
  embedded?: boolean;
  /** Horizontal reference lines on the price pane (the Radar's trigger / limit / stop). */
  levels?: ChartLevel[];
  /** Deterministic headless capture mode (only enabled via /capture/[symbol] behind RADAR_CAPTURE_MODE=1). */
  captureMode?: boolean;
};

type PaintData = { view: Bar[]; c: Computed; layers: Layers; markers: OverlayMarker[]; qsig: SignalMarker[]; anchors: number[]; tf: Tf; benchLabel: string; vpMode: "vr" | "fr"; vpRange: [number, number] | null };
type Painter = (d: PaintData) => void;

const t = (b: Bar) => b.t as UTCTimestamp;
const DEFAULT_BARS: Record<Tf, number> = { "5m": 160, "15m": 160, "1h": 160, "4h": 160, "1d": 180, "1w": 156, "1M": 84, "3M": 48 };
const MA_COLOR = { sma20: "#38bdf8", ema21: "#fbbf24", sma30: "#c084fc", sma50: "#22d3ee", sma200: "#fb7185" } as const;
const fade = (hex: string, a: number) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const AV_COLOR = ["#f59e0b", "#a78bfa", "#22d3ee", "#f472b6", "#84cc16", "#fb7185"] as const;
const PANE_PX = { c: 96, n: 150 } as const; // lower-pane height: compact (default) or tall
const SQZ_COLOR = { lime: "#4ade80", green: "#166534", red: "#f87171", maroon: "#7f1d1d" } as const;

type Ws = LineData<Time> | WhitespaceData<Time>;
/** Like `lineData` but a missing value becomes a whitespace point, so lines break (and keep their logical slot) instead of bridging gaps. `k` scales the values. */
const wsData = (view: Bar[], v: (number | null)[] | undefined, k = 1): Ws[] => view.map((b, i) => (typeof v?.[i] === "number" ? { time: t(b), value: (v[i] as number) * k } : { time: t(b) }));

const lineData = (view: Bar[], v: (number | null)[] | undefined, color?: (i: number) => string | undefined) =>
  view.flatMap((b, i) => {
    const x = v?.[i];
    return typeof x === "number" ? [{ time: t(b), value: x, ...(color ? { color: color(i) } : {}) }] : [];
  });

/** Interactive chart of the advanced module (ADR-0018). Client-only: candles, up to 18 indicators with no cap, crypto live feed and the 5-minute refresh. */
export function AdvancedChart({ symbol, name, kind, initialState, initial, markers, watchlist, embedded = false, levels = [], captureMode = false }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<ChartState>(initialState);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [anchorMode, setAnchorMode] = useState(false);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  const [listOpen, setListOpen] = useState(!embedded);
  const configSeqRef = useRef(0);
  const paintedConfigSeqRef = useRef(-1);
  const renderSeqRef = useRef(0);
  const vpProfileRef = useRef<VolumeProfile | null>(null);
  const recomputeVpRef = useRef<((d: PaintData) => void) | null>(null);
  const visibleRangeRef = useRef<CaptureVisibleRangeResolved | null>(null);
  const [captureCfg, setCaptureCfg] = useState<CaptureStateInternal>({ configSeq: 0, visibleRange: null, hudPosition: "top-left", candleClosed: null });
  const captureCfgRef = useRef(captureCfg);
  useEffect(() => {
    captureCfgRef.current = captureCfg;
  });
  useEffect(() => {
    const on = () => setFs(document.fullscreenElement !== null && document.fullscreenElement === workspaceRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else workspaceRef.current?.requestFullscreen().catch(() => undefined);
  }, []);
  const anchorRef = useRef<{ mode: boolean; add: (t: number) => void }>({ mode: false, add: () => undefined });
  const containerRef = useRef<HTMLDivElement>(null);
  const built = useRef<{ chart: IChartApi; paint: Painter; panes: number; len: number } | null>(null);
  const dataRef = useRef<PaintData | null>(null);

  const update = useCallback(
    (patch: Patch, opts: { server?: boolean } = {}) => {
      const next = { ...state, ...patch };
      setState(next);
      const qs = mergeChartQuery(window.location.search, serializeChartState(next, symbol));
      const url = `${pathname}${qs ? `?${qs}` : ""}`;
      if (opts.server) router.replace(url, { scroll: false });
      else window.history.replaceState(null, "", url);
    },
    [state, symbol, pathname, router],
  );

  const active = useMemo(() => activeFor(state.ind, kind, state.tf, symbol), [state.ind, kind, state.tf, symbol]);
  const stock = useStockFeed({ enabled: kind === "stock", symbol, tf: state.tf, ext: state.ext, mode: state.refresh, initial });
  const crypto = useCryptoFeed({ enabled: kind === "crypto", symbol: symbol as CryptoSymbol, tf: state.tf, wantPremium: active.has("prem"), freeze: captureMode });
  const base = kind === "stock" ? stock.base : crypto.base;
  const view = useMemo(() => viewBars(base, state.tf, kind), [base, state.tf, kind]);
  const bench = useBenchmark({ enabled: active.has("rs") || active.has("bres") || (active.has("qsig") && assetProfileOf(symbol) === "SINGLE_STOCK"), bench: state.bench, tf: state.tf });
  const coinbaseView = useMemo(() => (crypto.coinbase ? coinbaseForTf(crypto.coinbase, state.tf) : null), [crypto.coinbase, state.tf]);
  const computed = useMemo(
    () => computeIndicators({ bars: view, tf: state.tf, kind, active, cvd: state.cvd, ats: state.ats, bench: bench.bars, coinbase: coinbaseView, symbol }),
    [view, state.tf, kind, active, state.cvd, state.ats, bench.bars, coinbaseView, symbol],
  );
  const layers = useMemo(() => computeLayers(view, { av: state.av }, active), [view, state.av, active]);
  const hud = useMemo(() => (active.has("hud") ? riskHud(view, layers.lastAvwap, computed.volreg ?? volRegime(view, { tf: state.tf, kind })) : null), [active, view, layers.lastAvwap, computed.volreg, state.tf, kind]);
  const shownMarkers = useMemo(() => (active.has("sig") ? markers : []), [active, markers]);
  // Quantitative signal layer (block D2): only for stocks on 1D / 1W and only while its box is ticked. The Radar markers are read as context even when "Señales Radar" is off.
  const signalLayer = useMemo(() => (active.has("qsig") ? computeSignalLayer({ bars: view, bench: bench.bars, tf: state.tf, symbol, radar: markers }) : null), [active, view, bench.bars, state.tf, symbol, markers]);
  // Latest data for the chart's painters. Declared before the build effect so it is set when that one runs.
  useEffect(() => {
    dataRef.current = { view, c: computed, layers, markers: shownMarkers, qsig: signalLayer?.markers ?? [], anchors: active.has("avwap") ? state.av : [], tf: state.tf, benchLabel: state.bench, vpMode: state.vpm, vpRange: state.vpr };
  });
  const drawings = useDrawings(symbol);
  const drawingsRef = useRef(drawings);
  const layerRef = useRef<{ sync: () => void } | null>(null);
  useEffect(() => {
    drawingsRef.current = drawings;
  });
  // The anchor mode and the drawing tools both use the chart's clicks: switching one on switches the other off.
  const drawingsUi = useMemo(() => ({ ...drawings, setTool: (tool: Tool) => { drawings.setTool(tool); if (tool !== "cursor") setAnchorMode(false); } }), [drawings]);
  const addAnchor = useCallback(
    (tAnchor: number) => {
      if (state.av.includes(tAnchor) || state.av.length >= MAX_ANCHORS) return;
      update({ av: [...state.av, tAnchor].sort((a, b) => a - b) });
      setAnchorMode(false);
    },
    [state.av, update],
  );
  useEffect(() => {
    anchorRef.current = { mode: anchorMode, add: addAnchor };
  }, [anchorMode, addAnchor]);

  // ---- build (structure): runs when the set of series changes, not on every new candle ----
  const levelsKey = levels.map((l) => `${l.title}:${l.price}:${l.color}`).join(",");
  const structure = [symbol, state.tf, state.scale, [...active].sort().join(","), state.av.join(","), state.vpm, state.ph, kind, view.length > 0, fs, levelsKey, captureMode].join("|");
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !dataRef.current || dataRef.current.view.length === 0) return;
    const dark = isDark();
    const pal = chartPalette(dark);
    const intraday = isIntraday(state.tf);
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: pal.text, attributionLogo: true },
      grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
      localization: {
        locale: "es-ES",
        priceFormatter: (p: number) => num(p, kind === "crypto" ? 2 : Math.abs(p) >= 1000 ? 0 : 2),
        timeFormatter: (time: Time) => crosshairLabel(time as number, kind, intraday),
      },
      timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false, rightOffset: 4, tickMarkFormatter: (time: Time, type: number) => tickLabel(time as number, type, kind, intraday) },
      rightPriceScale: { borderVisible: false },
    });
    const painters: Painter[] = [];
    const add = (p: Painter) => painters.push(p);
    let paneIdx = 0;
    const nextPane = () => ++paneIdx;
    const noLabels = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false } as const;
    const capTitle = (title: string) => (captureMode ? {} : { title });

    // Pane 0: candles, volume and overlays
    const candles = chart.addSeries(CandlestickSeries, { upColor: pal.gain, downColor: pal.loss, wickUpColor: pal.gain, wickDownColor: pal.loss, borderVisible: false }, 0);
    candles.priceScale().applyOptions({ mode: state.scale === "log" ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal });
    add((d) => candles.setData(d.view.map((b) => ({ time: t(b), open: b.o, high: b.h, low: b.l, close: b.c }))));
    for (const l of levels) candles.createPriceLine({ price: l.price, color: chartColor(l.color, dark), title: l.title, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true });
    const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "vol", priceLineVisible: false, lastValueVisible: false }, 0);
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
    add((d) => vol.setData(d.view.map((b) => ({ time: t(b), value: b.v, color: b.c >= b.o ? pal.gainSoft : pal.lossSoft }))));

    for (const id of ["sma20", "ema21", "sma30", "sma50", "sma200"] as const) {
      if (!active.has(id)) continue;
      const s = chart.addSeries(LineSeries, { ...noLabels, color: MA_COLOR[id], lineWidth: id === "sma50" || id === "sma200" ? 2 : 1, ...capTitle(id === "ema21" ? "EMA21" : id.toUpperCase()) }, 0);
      add((d) => {
        const line = d.c.ribbon?.lines.find((l) => l.id === id);
        s.setData(lineData(d.view, line?.values, (i) => (line?.slope[i] === "down" ? fade(MA_COLOR[id], 0.45) : MA_COLOR[id])));
      });
    }
    if (active.has("bmsb")) {
      const band = new BandFillPrimitive([]);
      candles.attachPrimitive(band);
      add((d) => band.setPoints(d.view.map((b, i) => ({ t: b.t, upper: d.c.ribbon?.bmsb?.upper[i] ?? null, lower: d.c.ribbon?.bmsb?.lower[i] ?? null, color: "rgba(56,189,248,0.14)" }))));
    }
    if (active.has("bb")) {
      const mk = (title: string, style: LineStyle, noScale = false) =>
        chart.addSeries(LineSeries, { ...noLabels, color: "#94a3b8", lineWidth: 1, lineStyle: style, ...capTitle(title), ...(noScale ? { autoscaleInfoProvider: () => null } : {}) }, 0);
      const logBb = captureMode && state.scale === "log";
      const [up, mid, lo] = [mk("BB+", LineStyle.Solid, logBb), mk("BB", LineStyle.Dashed), mk("BB−", LineStyle.Solid, logBb)];
      const band = new BandFillPrimitive([]);
      candles.attachPrimitive(band);
      add((d) => {
        const bbLo = logBb ? d.c.bb?.lower.map((v) => (typeof v === "number" && v > 0 ? v : null)) : d.c.bb?.lower;
        up.setData(lineData(d.view, d.c.bb?.upper));
        mid.setData(lineData(d.view, d.c.bb?.mid));
        lo.setData(lineData(d.view, bbLo));
        band.setPoints(d.view.map((b, i) => ({ t: b.t, upper: d.c.bb?.upper[i] ?? null, lower: bbLo?.[i] ?? null, color: "rgba(148,163,184,0.10)" })));
      });
    }
    if (active.has("gc")) {
      const mid = chart.addSeries(LineSeries, { ...noLabels, color: pal.gain, lineWidth: 2, ...capTitle("Gaussian") }, 0);
      const up = chart.addSeries(LineSeries, { ...noLabels, color: "#64748b", lineWidth: 1, ...capTitle("G+") }, 0);
      const lo = chart.addSeries(LineSeries, { ...noLabels, color: "#64748b", lineWidth: 1, ...capTitle("G−") }, 0);
      const band = new BandFillPrimitive([]);
      candles.attachPrimitive(band);
      add((d) => {
        const g = d.c.gc;
        mid.setData(lineData(d.view, g?.mid, (i) => (g?.dir[i] === "down" ? pal.loss : pal.gain)));
        up.setData(lineData(d.view, g?.upper));
        lo.setData(lineData(d.view, g?.lower));
        band.setPoints(d.view.map((b, i) => ({ t: b.t, upper: g?.upper[i] ?? null, lower: g?.lower[i] ?? null, color: g?.dir[i] === "down" ? "rgba(240,104,91,0.16)" : "rgba(79,191,135,0.16)" })));
      });
    }
    if (active.has("ats")) {
      const s = chart.addSeries(LineSeries, { ...noLabels, color: pal.gain, lineWidth: 1, lineStyle: LineStyle.LargeDashed, ...capTitle(`Stop ATR ${state.ats}×`) }, 0);
      add((d) => s.setData(lineData(d.view, d.c.ats?.stop, (i) => (d.c.ats?.dir[i] === "down" ? pal.loss : pal.gain))));
    }
    if (active.has("lrb")) {
      const lines: { get: (c: Computed) => (number | null)[] | undefined; s: ISeriesApi<"Line"> }[] = [];
      const mk = (title: string, color: string, style: LineStyle, get: (c: Computed) => (number | null)[] | undefined) => lines.push({ get, s: chart.addSeries(LineSeries, { ...noLabels, color, lineWidth: 1, lineStyle: style, ...capTitle(title) }, 0) });
      mk("Regresión (descriptiva)", "#f59e0b", LineStyle.Solid, (c) => c.lrb?.mid);
      mk("+1σ", "#f59e0b", LineStyle.Dotted, (c) => c.lrb?.bands[0]?.upper);
      mk("−1σ", "#f59e0b", LineStyle.Dotted, (c) => c.lrb?.bands[0]?.lower);
      mk("+2σ", "#ef4444", LineStyle.Dotted, (c) => c.lrb?.bands[1]?.upper);
      mk("−2σ", "#22c55e", LineStyle.Dotted, (c) => c.lrb?.bands[1]?.lower);
      add((d) => lines.forEach((l) => l.s.setData(lineData(d.view, l.get(d.c)))));
    }
    if (active.has("donch")) {
      // The channel does not take part in the autoscale: a 252-bar channel would squash the candles.
      const mk = (title: string, color: string, style: LineStyle) => chart.addSeries(LineSeries, { ...noLabels, color, lineWidth: 1, lineStyle: style, ...capTitle(title), autoscaleInfoProvider: () => null }, 0);
      const up = mk("Donchian+", "#4ade80", LineStyle.Solid);
      const mid = mk("Donchian·", "#94a3b8", LineStyle.Dashed);
      const lo = mk("Donchian−", "#f87171", LineStyle.Solid);
      add((d) => {
        up.setData(wsData(d.view, d.c.donch?.upper));
        mid.setData(wsData(d.view, d.c.donch?.mid));
        lo.setData(wsData(d.view, d.c.donch?.lower));
      });
    }
    const cleanups: (() => void)[] = [];
    // ---- block B layers on the price pane ----
    if (active.has("avwap")) {
      state.av.forEach((anchorT, k) => {
        const color = AV_COLOR[k % AV_COLOR.length] as string;
        // The sigma bands do not take part in the price autoscale, so a wide band never squashes the candles.
        const mk = (title: string, width: 1 | 2, style: LineStyle, band = false) => chart.addSeries(LineSeries, { ...noLabels, color, lineWidth: width, lineStyle: style, ...capTitle(title), ...(band ? { autoscaleInfoProvider: () => null } : {}) }, 0);
        const main = mk(`AVWAP ${k + 1}`, 2, LineStyle.Solid);
        const b1 = active.has("avb1") ? [mk("+1σ", 1, LineStyle.Dotted, true), mk("−1σ", 1, LineStyle.Dotted, true)] : null;
        const b2 = active.has("avb2") ? [mk("+2σ", 1, LineStyle.Dashed, true), mk("−2σ", 1, LineStyle.Dashed, true)] : null;
        const fill = b1 ? new BandFillPrimitive([]) : null;
        if (fill) candles.attachPrimitive(fill);
        add((d) => {
          const a = d.layers.avwaps.find((x) => x.anchorT === anchorT)?.avwap;
          main.setData(lineData(d.view, a?.vwap));
          b1?.[0]?.setData(lineData(d.view, a?.upper1));
          b1?.[1]?.setData(lineData(d.view, a?.lower1));
          b2?.[0]?.setData(lineData(d.view, a?.upper2));
          b2?.[1]?.setData(lineData(d.view, a?.lower2));
          fill?.setPoints(d.view.map((b, i) => ({ t: b.t, upper: a?.upper1[i] ?? null, lower: a?.lower1[i] ?? null, color: fade(color, 0.1) })));
        });
      });
    }
    if (["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"].some((id) => active.has(id as never))) {
      const prim = new ShapesPrimitive();
      candles.attachPrimitive(prim);
      add((d) => prim.setShapes(smcShapes(d.view, d.layers.smc, active)));
    }
    if (active.has("vp")) {
      const vp = new VolumeProfilePrimitive(null);
      candles.attachPrimitive(vp);
      let last = "";
      const compute = (d: PaintData) => {
        const n = d.view.length;
        let profile: VolumeProfile | null = null;
        if (n) {
          if (d.vpMode === "fr" && d.vpRange) {
            const from = anchorIndexFor(d.view, d.vpRange[0]) ?? 0;
            let to = n - 1;
            while (to > 0 && (d.view[to] as Bar).t > (d.vpRange as [number, number])[1]) to--;
            profile = volumeProfile(d.view, from, to);
          } else {
            const r = chart.timeScale().getVisibleLogicalRange();
            profile = volumeProfile(d.view, r ? Math.max(0, Math.floor(r.from)) : 0, r ? Math.min(n - 1, Math.ceil(r.to)) : n - 1);
          }
        }
        if (captureMode) vpProfileRef.current = profile;
        const key = `${n}|${profile?.fromIndex}|${profile?.toIndex}|${profile?.total}`;
        if (key !== last) {
          last = key;
          vp.setProfile(profile);
        }
      };
      add(compute);
      if (captureMode) {
        recomputeVpRef.current = compute;
        cleanups.push(() => {
          recomputeVpRef.current = null;
          vpProfileRef.current = null;
        });
      }
      // Visible Range: recompute while panning or zooming, at most once per animation frame
      let raf = 0;
      chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const d = dataRef.current;
          if (d && d.vpMode === "vr") compute(d);
        });
      });
      cleanups.push(() => cancelAnimationFrame(raf));
    }
    chart.subscribeClick((param) => {
      if (anchorRef.current.mode && drawingsRef.current.tool === "cursor" && typeof param.time === "number") anchorRef.current.add(param.time);
    });
    // Drawing tools (block C2): lines, trend lines / rays and zone blocks with the OHLC magnet, stored per symbol in localStorage.
    const layer = attachDrawingsLayer({ chart, series: candles, el, getApi: () => drawingsRef.current, getBars: () => dataRef.current?.view ?? [], handleFill: dark ? "#0f172a" : "#ffffff", log: state.scale === "log", endStamped: kind === "stock" && (state.tf === "1w" || state.tf === "1M" || state.tf === "3M") });
    layerRef.current = layer;
    cleanups.push(() => {
      layer.destroy();
      layerRef.current = null;
    });

    const sigMarkers = createSeriesMarkers(candles, []);
    add((d) => {
      const times = d.view.map((b) => b.t);
      const ms: SeriesMarker<Time>[] = [];
      for (const m of d.markers) {
        const at = snapToBar(times, m.date, d.tf);
        if (at === null) continue;
        ms.push({ time: at as UTCTimestamp, position: m.kind === "exit" ? "aboveBar" : "belowBar", shape: m.kind === "exit" ? "arrowDown" : m.kind === "fill" ? "arrowUp" : "circle", color: m.kind === "exit" ? pal.loss : m.kind === "fill" ? pal.gain : pal.ink, text: m.text });
      }
      d.anchors.forEach((a, k) => {
        const i = anchorIndexFor(d.view, a);
        if (i !== null) ms.push({ time: t(d.view[i] as Bar), position: "belowBar", shape: "square", color: AV_COLOR[k % AV_COLOR.length] as string, text: `A${k + 1}` });
      });
      sigMarkers.setMarkers(ms.sort((a, b) => (a.time as number) - (b.time as number)));
    });
    if (active.has("qsig")) {
      // Block D2: discreet markers only where the relevant action changes. A separate marker set, so it never interferes with the Radar signals above.
      const qsigMarkers = createSeriesMarkers(candles, []);
      const style: Record<SignalAction, { position: "belowBar" | "aboveBar"; shape: "arrowUp" | "arrowDown" | "circle" | "square"; color: string }> = {
        Compra: { position: "belowBar", shape: "arrowUp", color: pal.gain },
        Acumular: { position: "belowBar", shape: "arrowUp", color: "#38bdf8" },
        Reducir: { position: "aboveBar", shape: "arrowDown", color: "#f59e0b" },
        Salida: { position: "aboveBar", shape: "arrowDown", color: pal.loss },
        Veto: { position: "aboveBar", shape: "square", color: pal.muted },
      };
      add((d) => qsigMarkers.setMarkers(d.qsig.map((m) => ({ time: m.time as UTCTimestamp, ...style[m.action], text: m.action }))));
    }

    // Lower panes (one per active pane indicator, no cap)
    if (active.has("rvol")) {
      const p = nextPane();
      const s = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, title: "RVOL" }, p);
      s.createPriceLine({ price: 1.5, color: "#f59e0b", lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      s.createPriceLine({ price: 2.5, color: "#ef4444", lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      add((d) => s.setData(d.view.flatMap((b, i) => { const v = d.c.rvol?.[i]; if (typeof v !== "number") return []; const l = rvolLevel(v); return [{ time: t(b), value: v, color: l === "clímax" ? "#ef4444" : l === "alto" ? "#f59e0b" : pal.faint }]; })));
    }
    if (active.has("cvd")) {
      const s = chart.addSeries(LineSeries, { color: "#38bdf8", lineWidth: 1, priceLineVisible: false, title: "CVD" }, nextPane());
      add((d) => {
        s.applyOptions({ title: d.c.cvd?.estimated ? "CVD (Est.)" : "CVD" });
        s.setData(lineData(d.view, d.c.cvd?.values));
      });
    }
    if (active.has("rs")) {
      const s = chart.addSeries(LineSeries, { color: "#a78bfa", lineWidth: 1, priceLineVisible: false, title: "RS" }, nextPane());
      s.createPriceLine({ price: 0, color: pal.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      add((d) => {
        s.applyOptions({ title: `RS vs ${d.benchLabel}` });
        s.setData(lineData(d.view, d.c.rs));
      });
    }
    if (active.has("prem")) {
      const s = chart.addSeries(HistogramSeries, { priceLineVisible: false, title: "Premium % (USD/USDT)", priceFormat: { type: "price", precision: 3, minMove: 0.001 } }, nextPane());
      add((d) => s.setData(d.view.flatMap((b, i) => { const v = d.c.prem?.[i]; return typeof v === "number" ? [{ time: t(b), value: v, color: v >= 0 ? pal.gain : pal.loss }] : []; })));
    }
    if (active.has("sqz")) {
      const p = nextPane();
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: captureMode, title: "Squeeze" }, p);
      const z = chart.addSeries(LineSeries, { ...noLabels, color: pal.faint, lineWidth: 1 }, p);
      const zm = createSeriesMarkers(z, []);
      add((d) => {
        h.setData(d.view.flatMap((b, i) => { const v = d.c.sqz?.val[i]; const c = d.c.sqz?.color[i]; return typeof v === "number" && c ? [{ time: t(b), value: v, color: SQZ_COLOR[c] }] : []; }));
        z.setData(d.view.map((b) => ({ time: t(b), value: 0 })));
        zm.setMarkers(d.view.flatMap((b, i) => { const s = d.c.sqz?.state[i]; return s && s !== "none" ? [{ time: t(b), position: "inBar" as const, shape: "circle" as const, color: s === "on" ? pal.ink : pal.muted }] : []; }));
      });
    }
    if (active.has("wt")) {
      const p = nextPane();
      const hist = chart.addSeries(HistogramSeries, { ...noLabels, color: "rgba(148,163,184,0.35)" }, p);
      const w1 = chart.addSeries(LineSeries, { ...noLabels, color: "#38bdf8", lineWidth: 1, title: "WT1" }, p);
      const w2 = chart.addSeries(LineSeries, { ...noLabels, color: "#f87171", lineWidth: 1, title: "WT2" }, p);
      const mf = chart.addSeries(LineSeries, { ...noLabels, color: "#fbbf24", lineWidth: 1, priceScaleId: "mf", title: "MF" }, p);
      mf.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      add((d) => {
        hist.setData(lineData(d.view, d.c.wt?.hist));
        w1.setData(lineData(d.view, d.c.wt?.wt1));
        w2.setData(lineData(d.view, d.c.wt?.wt2));
        mf.setData(lineData(d.view, d.c.wt?.mf));
      });
    }
    if (active.has("cipb")) {
      // Block E1: VuManChu Cipher B in ONE compact pane. Drawing order = stacking order: money-flow wave, VWAP histogram, WT1 (light blue), WT2 (darker blue).
      const p = nextPane();
      const wave = (line: string, fill: string, opts: { title?: string; width?: 1 | 2 } = {}) =>
        chart.addSeries(BaselineSeries, { ...noLabels, baseValue: { type: "price", price: 0 }, topLineColor: line, bottomLineColor: line, topFillColor1: fill, topFillColor2: fill, bottomFillColor1: fill, bottomFillColor2: fill, lineWidth: opts.width ?? 1, ...(opts.title ? { title: opts.title } : {}) }, p);
      const mf = chart.addSeries(BaselineSeries, { ...noLabels, baseValue: { type: "price", price: 0 }, topLineColor: "rgba(34,197,94,0.7)", topFillColor1: "rgba(34,197,94,0.38)", topFillColor2: "rgba(34,197,94,0.38)", bottomLineColor: "rgba(239,68,68,0.7)", bottomFillColor1: "rgba(239,68,68,0.38)", bottomFillColor2: "rgba(239,68,68,0.38)", lineWidth: 1 }, p);
      const vw = chart.addSeries(HistogramSeries, { ...noLabels, color: "rgba(251,191,36,0.5)" }, p);
      const w1 = wave("#7dd3fc", "rgba(125,211,252,0.26)");
      const w2 = wave("#2563eb", "rgba(37,99,235,0.38)", { title: "Cipher B · WT2" });
      for (const [price, style] of [[0, LineStyle.Solid], [53, LineStyle.Dotted], [-53, LineStyle.Dotted], [60, LineStyle.Dashed], [-60, LineStyle.Dashed]] as const) w2.createPriceLine({ price, color: pal.faint, lineStyle: style, lineWidth: 1, axisLabelVisible: false, title: "" });
      const dots = createSeriesMarkers(w2, []);
      const divs = new DivergenceLinesPrimitive();
      w2.attachPrimitive(divs);
      add((d) => {
        const cb = d.c.cipb;
        mf.setData(wsData(d.view, cb?.mfi));
        vw.setData(lineData(d.view, cb?.wtVwap));
        w1.setData(wsData(d.view, cb?.wt1));
        w2.setData(wsData(d.view, cb?.wt2));
        dots.setMarkers(
          d.view.flatMap((b, i): SeriesMarker<Time>[] => {
            if (cb?.bullCross[i]) return [{ time: t(b), position: "inBar", shape: "circle", color: cb.strongBull[i] ? "#22c55e" : "rgba(34,197,94,0.55)", size: cb.strongBull[i] ? 2 : 1 }];
            if (cb?.bearCross[i]) return [{ time: t(b), position: "inBar", shape: "circle", color: cb.strongBear[i] ? "#ef4444" : "rgba(239,68,68,0.55)", size: cb.strongBear[i] ? 2 : 1 }];
            return [];
          }),
        );
        divs.setDivergences(cb?.divergences ?? []);
      });
    }
    if (active.has("rsi")) {
      const p = nextPane();
      const r = chart.addSeries(LineSeries, { color: pal.ink, lineWidth: 1, priceLineVisible: false, title: "RSI14" }, p);
      const m = chart.addSeries(LineSeries, { ...noLabels, color: "#f59e0b", lineWidth: 1, title: "MA" }, p);
      for (const v of [30, 50, 70]) r.createPriceLine({ price: v, color: pal.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      const rm = createSeriesMarkers(r, []);
      add((d) => {
        r.setData(lineData(d.view, d.c.rsi?.rsi));
        m.setData(lineData(d.view, d.c.rsi?.ma));
        rm.setMarkers(
          (d.c.rsi?.divergences ?? []).flatMap((dv) => {
            const b = d.view[dv.toIndex];
            if (!b) return [];
            return [{ time: t(b), position: dv.kind === "bullish" ? ("belowBar" as const) : ("aboveBar" as const), shape: dv.kind === "bullish" ? ("arrowUp" as const) : ("arrowDown" as const), color: dv.kind === "bullish" ? pal.gain : pal.loss, text: dv.kind === "bullish" ? "Div+" : "Div−" }];
          }),
        );
      });
    }
    if (active.has("atr")) {
      const p = nextPane();
      const a = chart.addSeries(LineSeries, { color: "#22d3ee", lineWidth: 1, priceLineVisible: false, title: "ATR $" }, p);
      const pc = chart.addSeries(LineSeries, { ...noLabels, color: "#f472b6", lineWidth: 1, priceScaleId: "atrpct", title: "ATR %" }, p);
      pc.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      add((d) => {
        a.setData(lineData(d.view, d.c.atr?.abs));
        pc.setData(lineData(d.view, d.c.atr?.pct));
      });
    }

    // ---- block C: quantitative panes ----
    const zero = (s: ISeriesApi<"Line">, price = 0) => s.createPriceLine({ price, color: pal.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
    if (active.has("volreg")) {
      const p = nextPane();
      const s = chart.addSeries(LineSeries, { color: "#f59e0b", lineWidth: 1, priceLineVisible: false, title: "Vol %", priceFormat: { type: "price", precision: 1, minMove: 0.1 } }, p);
      const pc = chart.addSeries(LineSeries, { ...noLabels, color: "#94a3b8", lineWidth: 1, lineStyle: LineStyle.Dotted, priceScaleId: "volpct", title: "pct" }, p);
      pc.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      zero(pc, 20);
      zero(pc, 80);
      add((d) => {
        s.applyOptions({ title: `Vol ${d.c.volreg?.estimator ?? ""} %` });
        s.setData(wsData(d.view, d.c.volreg?.values, 100));
        pc.setData(wsData(d.view, d.c.volreg?.pct));
      });
    }
    if (active.has("advol")) {
      const p = nextPane();
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: captureMode, title: "η vol. $" }, p);
      const z = chart.addSeries(LineSeries, { ...noLabels, color: "#22d3ee", lineWidth: 1, priceScaleId: "illiqz", title: "ILLIQ z" }, p);
      z.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      add((d) => {
        h.setData(d.view.map((b, i) => { const v = d.c.advol?.eta[i]; return typeof v === "number" ? { time: t(b), value: v, color: d.c.advol?.highTurnoverAlert[i] ? "#f59e0b" : pal.faint } : { time: t(b) }; }));
        z.setData(wsData(d.view, d.c.advol?.illiqZ));
      });
    }
    if (active.has("arm")) {
      const s = chart.addSeries(LineSeries, { color: "#a78bfa", lineWidth: 1, priceLineVisible: false, title: "Spread AR (pb)", priceFormat: { type: "price", precision: 1, minMove: 0.1 } }, nextPane());
      add((d) => s.setData(wsData(d.view, d.c.arm?.bps)));
    }
    if (active.has("ovid")) {
      const p = nextPane();
      const on = chart.addSeries(LineSeries, { color: "#38bdf8", lineWidth: 1, priceLineVisible: false, title: "Overnight 21 %", priceFormat: { type: "price", precision: 1, minMove: 0.1 } }, p);
      const id = chart.addSeries(LineSeries, { ...noLabels, color: "#fbbf24", lineWidth: 1, title: "Intradía 21 %" }, p);
      zero(on);
      add((d) => {
        on.setData(wsData(d.view, d.c.ovid?.onSum, 100));
        id.setData(wsData(d.view, d.c.ovid?.idSum, 100));
      });
    }
    if (active.has("tsmom")) {
      const p = nextPane();
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, title: "TSMOM z" }, p);
      const w = chart.addSeries(LineSeries, { ...noLabels, color: "#f472b6", lineWidth: 1, priceScaleId: "tsw", title: "peso" }, p);
      w.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      zero(w, 2);
      zero(w, -2);
      add((d) => {
        h.setData(d.view.map((b, i) => { const v = d.c.tsmom?.trendZ[i]; return typeof v === "number" ? { time: t(b), value: v, color: v >= 0 ? pal.gainSoft : pal.lossSoft } : { time: t(b) }; }));
        w.setData(wsData(d.view, d.c.tsmom?.targetWeight));
      });
    }
    if (active.has("shext")) {
      const p = nextPane();
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, title: "Ext. z", priceFormat: { type: "price", precision: 2, minMove: 0.01 } }, p);
      for (const v of [0, 2, -2]) h.createPriceLine({ price: v, color: pal.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      add((d) => {
        h.applyOptions({ title: `Ext. ${d.c.shext?.k ?? ""}b z` });
        h.setData(d.view.map((b, i) => { const v = d.c.shext?.extZ[i]; return typeof v === "number" ? { time: t(b), value: v, color: v >= 1.25 ? pal.gain : v <= -2 ? "#f59e0b" : pal.faint } : { time: t(b) }; }));
      });
    }
    if (active.has("bres")) {
      const p = nextPane();
      const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, title: "Mom. residual z", priceFormat: { type: "price", precision: 2, minMove: 0.01 } }, p);
      const b = chart.addSeries(LineSeries, { ...noLabels, color: "#a78bfa", lineWidth: 1, priceScaleId: "bresb", title: "beta" }, p);
      b.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      h.createPriceLine({ price: 0, color: pal.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      zero(b, 1);
      add((d) => {
        h.applyOptions({ title: `Mom. residual z vs ${d.benchLabel}` });
        h.setData(d.view.map((bar, i) => { const v = d.c.bres?.resMomZ[i]; return typeof v === "number" ? { time: t(bar), value: v, color: v >= 0 ? pal.gainSoft : pal.lossSoft } : { time: t(bar) }; }));
        b.setData(wsData(d.view, d.c.bres?.beta));
      });
    }
    if (active.has("tail")) {
      const p = nextPane();
      const m = chart.addSeries(LineSeries, { color: "#f59e0b", lineWidth: 1, priceLineVisible: false, title: "MAX %", priceFormat: { type: "price", precision: 1, minMove: 0.1 } }, p);
      const dd = chart.addSeries(LineSeries, { ...noLabels, color: "#f87171", lineWidth: 1, priceScaleId: "taildd", title: "DD %" }, p);
      dd.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      const mm = createSeriesMarkers(m, []);
      add((d) => {
        m.applyOptions({ title: `MAX(${d.tf === "1w" ? 3 : 5}) %` });
        m.setData(wsData(d.view, d.c.tail?.maxReturnMean, 100));
        dd.setData(wsData(d.view, d.c.tail?.drawdownFromPeak, 100));
        mm.setMarkers(d.view.flatMap((b, i) => (d.c.tail?.bearReboundPrecondition[i] === true ? [{ time: t(b), position: "aboveBar" as const, shape: "circle" as const, color: "#f59e0b", text: "rebote" }] : [])));
      });
    }
    if (active.has("isr")) {
      const p = nextPane();
      const step = { lineType: LineType.WithSteps, lineWidth: 1, priceLineVisible: false, lastValueVisible: false } as const;
      const a = chart.addSeries(LineSeries, { ...step, color: "#38bdf8", title: "ONFH z" }, p);
      const b = chart.addSeries(LineSeries, { ...step, color: "#fbbf24", title: "ROD z" }, p);
      const c3 = chart.addSeries(LineSeries, { ...step, color: "#c084fc", title: "−ROD3 z" }, p);
      zero(a);
      add((d) => {
        const etf = d.c.isr?.assetType === "INDEX_ETF";
        a.setData(etf ? wsData(d.view, d.c.isr?.onfhZ) : []);
        b.setData(etf ? wsData(d.view, d.c.isr?.rodZ) : []);
        c3.setData(etf ? [] : wsData(d.view, d.c.isr?.rod3Inv));
      });
    }

    const captureLabels = captureMode ? new CaptureLineLabelsPrimitive() : null;
    if (captureLabels) candles.attachPrimitive(captureLabels);

    const panes = chart.panes();
    // Heights in pixels: the price pane keeps its protagonism, lower panes are compact (or tall with "Paneles: Amplios").
    // The price pane follows the window: in full screen it fills it (minus the lower panes); otherwise it takes what is left under the toolbars, between 420 and 720 px.
    const px = captureMode ? (paneIdx >= 3 ? 160 : 190) : PANE_PX[state.ph];
    const vh = window.innerHeight;
    const availH = el.clientHeight > 100 ? el.clientHeight : vh - 120;
    const h0 = captureMode
      ? Math.max(320, availH - paneIdx * px - 30)
      : el.clientWidth < 640
        ? 380
        : fs
          ? Math.max(320, vh - 170 - paneIdx * px)
          : Math.min(720, Math.max(420, vh - 360));
    // Stretch factors proportional to the wanted pixels (a sequence of `setHeight` calls rescales the panes already set, which squashed the lower panes once there were six or more).
    panes[0]?.setStretchFactor(h0);
    for (const p of panes.slice(1)) p.setStretchFactor(px);
    if (captureMode) {
      for (let i = 1; i <= paneIdx; i++) {
        chart.priceScale("right", i).applyOptions({ mode: PriceScaleMode.Normal });
      }
    }
    chart.subscribeCrosshairMove((param) => setHoverT(typeof param.time === "number" ? param.time : null));

    const paint: Painter = (d) => {
      const prev = built.current;
      const range: LogicalRange | null = prev ? chart.timeScale().getVisibleLogicalRange() : null;
      for (const p of painters) p(d);
      const n = d.view.length;
      if (captureMode) {
        const overlayLabels = buildCaptureOverlayLabels(d, active, state.ats, pal);
        const hasSmc = ["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"].some((id) => active.has(id as never));
        const win = computeVisibleLogicalWindow(d.view, captureCfgRef.current.visibleRange, DEFAULT_BARS[d.tf], active.has("vp"), overlayLabels.length > 0 || hasSmc, captureCfgRef.current.rightPadBars);
        if (win) {
          chart.timeScale().setVisibleLogicalRange({ from: win.logicalFrom, to: win.logicalTo });
          visibleRangeRef.current = {
            fromIndex: win.fromIndex,
            toIndex: win.toIndex,
            fromTs: (d.view[win.fromIndex] as Bar).t,
            toTs: (d.view[win.toIndex] as Bar).t,
          };
          recomputeVpRef.current?.(d);
        }
        captureLabels?.setLabels(overlayLabels, n ? (d.view[n - 1] as Bar).t : null, active.has("vp"));
        paintedConfigSeqRef.current = captureCfgRef.current.configSeq;
        renderSeqRef.current += 1;
      } else if (range && prev) {
        const shift = range.to >= prev.len - 1 ? n - prev.len : 0; // at the live edge: follow new candles
        chart.timeScale().setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
      } else {
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - DEFAULT_BARS[d.tf]), to: n + 4 });
      }
      if (built.current) built.current.len = n;
    };
    built.current = { chart, paint, panes: paneIdx, len: 0 };
    if (!captureMode) el.style.height = `${h0 + paneIdx * px + 30}px`;
    paint(dataRef.current);
    layer.sync();
    return () => {
      for (const c of cleanups) c();
      chart.remove();
      built.current = null;
    };
    // `structure` captures every structural dependency; candles and indicator values flow through `paint` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure]);

  // ---- data: repaint when candles or indicator values change (live ticks, refresh) without rebuilding the chart ----
  useEffect(() => {
    if (built.current && dataRef.current) built.current.paint(dataRef.current);
  }, [view, computed, layers, shownMarkers, signalLayer, state.bench, state.av, state.vpm, state.vpr, captureCfg]);

  useEffect(() => {
    layerRef.current?.sync();
  }, [drawings.list, drawings.selectedId, drawings.pending, drawings.tool, drawings.magnet, drawings.color, view]);

  const idx = useMemo(() => {
    if (hoverT === null) return view.length - 1;
    const i = view.findIndex((b) => b.t === hoverT);
    return i === -1 ? view.length - 1 : i;
  }, [hoverT, view]);
  const readouts = useMemo(() => buildReadouts(view, computed, idx, { benchLabel: state.bench }), [view, computed, idx, state.bench]);
  const card = useMemo(() => (signalLayer ? signalCard(signalLayer, idx) : null), [signalLayer, idx]);
  const bar = view[idx];
  const prevBar = view[idx - 1];
  const intradayTf = isIntraday(state.tf);
  const labelOf = useCallback((tt: number) => crosshairLabel(tt, kind, intradayTf), [kind, intradayTf]);
  const range = useMemo(() => (view.length ? { first: (view[0] as Bar).t, last: (view[view.length - 1] as Bar).t } : null), [view]);
  useEffect(() => {
    if (containerRef.current) containerRef.current.style.cursor = anchorMode ? "crosshair" : "";
  }, [anchorMode]);

  const captureSnapRef = useRef<{
    symbol: string;
    state: ChartState;
    active: IndicatorId[];
    view: Bar[];
    computed: Computed;
    layers: Layers;
    hud: ReturnType<typeof riskHud>;
    readouts: Readout[];
    cryptoStatus: string;
    cryptoError: string | null;
    benchLoading: boolean;
    benchError: string | null;
    coinbaseDone: boolean;
    premiumError: string | null;
  } | null>(null);
  useEffect(() => {
    if (!captureMode) return;
    captureSnapRef.current = {
      symbol,
      state,
      active: [...active],
      view,
      computed,
      layers,
      hud,
      readouts,
      cryptoStatus: crypto.status,
      cryptoError: crypto.error,
      benchLoading: bench.loading,
      benchError: bench.error,
      coinbaseDone: crypto.coinbaseDone,
      premiumError: crypto.premiumError,
    };
  });

  useEffect(() => {
    if (!captureMode) return;
    window.__radarCapture = {
      applyConfig: (cfg: CaptureConfigInput) => {
        const nextSeq = ++configSeqRef.current;
        const d = defaultChartState(symbol);
        const nextState: ChartState = {
          ...d,
          tf: cfg.tf ?? d.tf,
          scale: cfg.scale ?? d.scale,
          ind: cfg.ind ?? [],
          bench: cfg.bench ?? d.bench,
          cvd: cfg.cvd ?? d.cvd,
          ats: cfg.ats ?? d.ats,
          av: cfg.av ?? [],
          vpm: cfg.vpm ?? "vr",
          vpr: cfg.vpr ?? null,
          ph: cfg.ph ?? "c",
        };
        setState(nextState);
        setCaptureCfg({
          configSeq: nextSeq,
          visibleRange: cfg.visibleRange ?? null,
          hudPosition: cfg.hudPosition ?? "top-left",
          rightPadBars: cfg.rightPadBars,
          candleClosed: cfg.candleClosed ?? null,
        });
        return nextSeq;
      },
      getStatus: () => {
        const m = captureSnapRef.current;
        const activeSet = new Set(m?.active ?? []);
        const cryptoReady = m?.cryptoStatus === "frozen";
        const benchReady = !activeSet.has("rs") || !m?.benchLoading;
        const cbReady = !activeSet.has("prem") || Boolean(m?.coinbaseDone);
        const vpReady = !activeSet.has("vp") || vpProfileRef.current !== null;
        const painted = paintedConfigSeqRef.current === configSeqRef.current && built.current !== null;
        return {
          ready: Boolean(m && m.view.length > 0 && cryptoReady && benchReady && cbReady && vpReady && painted),
          configSeq: configSeqRef.current,
          paintedConfigSeq: paintedConfigSeqRef.current,
          renderSeq: renderSeqRef.current,
          barCount: m?.view.length ?? 0,
          tf: m?.state.tf ?? initialState.tf,
          scale: m?.state.scale ?? initialState.scale,
          activeInd: m?.active ?? [],
          cryptoStatus: m?.cryptoStatus ?? "loading",
          cryptoError: m?.cryptoError ?? null,
          benchLoading: m?.benchLoading ?? false,
          benchError: m?.benchError ?? null,
          coinbaseDone: m?.coinbaseDone ?? true,
          premiumError: m?.premiumError ?? null,
          vpReady,
        };
      },
      getExportData: () => {
        const m = captureSnapRef.current;
        if (!m) return null;
        return {
          symbol: m.symbol,
          tf: m.state.tf,
          scale: m.state.scale,
          active: m.active,
          state: m.state,
          bars: m.view,
          visibleRange: visibleRangeRef.current,
          computed: m.computed,
          layers: m.layers,
          hud: m.hud,
          volumeProfile: vpProfileRef.current,
          readouts: m.readouts,
          benchError: m.benchError,
          premiumError: m.premiumError,
        };
      },
    };
    return () => {
      delete window.__radarCapture;
    };
  }, [captureMode, symbol, initialState.tf, initialState.scale]);

  const captureLegend = useMemo(
    () =>
      captureMode
        ? buildCaptureLegend(
            { view, c: computed, layers, anchors: active.has("avwap") ? state.av : [], benchLabel: state.bench },
            active,
            state.ats,
            { gain: "#4fbf87", loss: "#f0685b", ink: "#f5f5f5" },
          )
        : [],
    [captureMode, view, computed, layers, active, state.av, state.bench, state.ats],
  );

  const loading = kind === "crypto" ? crypto.status === "loading" && view.length === 0 : false;
  const failure = kind === "crypto" ? (crypto.status === "error" ? crypto.error : null) : initial ? null : "Sin datos";
  const badge =
    kind === "crypto"
      ? {
          label:
            crypto.status === "live"
              ? "Binance WS · en vivo"
              : crypto.status === "frozen"
                ? "Binance · snapshot congelado"
                : crypto.status === "reconnecting"
                  ? "Binance REST · reconectando…"
                  : crypto.status === "error"
                    ? "Binance · sin conexión"
                    : "Binance · cargando…",
          fetchedAt: crypto.fetchedAt,
          live: crypto.status === "live",
          note: crypto.premiumError ?? bench.error,
        }
      : { label: stock.meta?.label ?? "Sin fuente", fetchedAt: stock.meta?.fetchedAt ?? null, live: false, note: stock.meta?.note ?? bench.error };

  if (captureMode) {
    return (
      <div ref={workspaceRef} className="bg-background text-foreground flex h-full w-full flex-col gap-1.5 overflow-hidden px-3 py-2">
        <header className="border-border/70 flex shrink-0 flex-col gap-1 border-b pb-1.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold tracking-tight">{symbol}</span>
              {name && <span className="text-muted-foreground text-xs">{name}</span>}
              <span className="bg-muted rounded px-1.5 py-0.5 text-xs font-semibold">{TF_LABEL[state.tf]}</span>
              <span className="bg-muted rounded px-1.5 py-0.5 text-xs">{state.scale === "log" ? "Escala log" : "Escala lineal"}</span>
              {captureCfg.candleClosed !== null && (
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${captureCfg.candleClosed ? "bg-muted text-foreground" : "bg-amber-500/15 text-amber-400"}`}>
                  {captureCfg.candleClosed ? "Vela cerrada" : "Vela en curso"}
                </span>
              )}
            </div>
            {bar && (
              <div className="flex flex-wrap items-center gap-x-3 text-xs tabular-nums">
                <span>
                  <span className="text-muted-foreground">A </span>
                  {num(bar.o, 2)}
                </span>
                <span>
                  <span className="text-muted-foreground">M </span>
                  {num(bar.h, 2)}
                </span>
                <span>
                  <span className="text-muted-foreground">m </span>
                  {num(bar.l, 2)}
                </span>
                <span>
                  <span className="text-muted-foreground">C </span>
                  {num(bar.c, 2)}
                </span>
                {prevBar && (
                  <span className={bar.c >= prevBar.c ? "text-green-500" : "text-red-500"}>
                    {(((bar.c - prevBar.c) / prevBar.c) * 100).toLocaleString("es-ES", { signDisplay: "always", maximumFractionDigits: 2 })} %
                  </span>
                )}
                <span className="text-muted-foreground">Vol {bar.v.toLocaleString("es-ES", { maximumFractionDigits: 0 })}</span>
                <span className="text-muted-foreground">({new Date(bar.t * 1000).toISOString().slice(0, 10)})</span>
              </div>
            )}
          </div>
          {(captureLegend.length > 0 || readouts.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
              {captureLegend.map((item) => (
                <span key={item.id} className="inline-flex items-center gap-1.5 font-medium">
                  <span aria-hidden className="inline-block h-0.5 w-3.5" style={{ backgroundColor: item.dashed ? "transparent" : item.color, borderTop: item.dashed ? `2px dashed ${item.color}` : undefined }} />
                  <span>{item.label}</span>
                  {item.detail && <span className="text-muted-foreground tabular-nums">{item.detail}</span>}
                </span>
              ))}
              {readouts.map((r) => (
                <span key={`rd-${r.id}`} className={`tabular-nums ${r.tone === "up" ? "text-green-500" : r.tone === "down" ? "text-red-500" : r.tone === "warn" ? "text-amber-500" : "text-muted-foreground"}`}>
                  {r.label}: {r.value}
                </span>
              ))}
            </div>
          )}
        </header>
        <div className="relative min-h-0 flex-1 w-full">
          {hud && <RiskHudPanel hud={hud} unit="$" className={HUD_POS_CLASS[captureCfg.hudPosition]} />}
          <div ref={containerRef} className="h-full w-full" />
          {loading && <div className="text-muted-foreground absolute inset-0 grid place-items-center text-sm">Cargando velas…</div>}
          {failure && (
            <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-red-600">
              {failure}
            </div>
          )}
        </div>
        <div className="shrink-0">
          <SourceBadge label={badge.label} fetchedAt={badge.fetchedAt} note={badge.note} live={false} status={`${TF_LABEL[state.tf]} · hora UTC`} />
        </div>
      </div>
    );
  }

  return (
    <div ref={workspaceRef} className={`flex flex-col gap-2 ${fs ? "bg-background h-screen overflow-auto p-3" : ""}`}>
      <ChartToolbar
        symbol={symbol}
        kind={kind}
        state={state}
        onChange={update}
        hasSignals={markers.length > 0}
        watchlist={watchlist}
        fullscreen={{ on: fs, toggle: toggleFullscreen }}
        embedded={embedded}
        refresh={{ busy: stock.status === "loading", cooldownLeftSec: stock.cooldownLeftSec, onManual: stock.manual, idleReason: kind === "stock" ? stock.idleReason : "Cripto: WebSocket en vivo, sin sondeo", error: kind === "stock" ? stock.error : null }}
      />
      <LayerControls
        state={state}
        avwapOn={active.has("avwap")}
        vpOn={active.has("vp")}
        anchorMode={anchorMode}
        setAnchorMode={(on) => {
          setAnchorMode(on);
          if (on) drawings.setTool("cursor");
        }}
        labelOf={labelOf}
        range={range}
        onChange={update}
      />
      {card && <SignalCard card={card} />}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
      <div className="flex min-w-0 flex-1 items-start gap-2">
      <DrawingRail api={drawingsUi} />
      <div className="relative min-w-0 flex-1">
        <DrawingOverlay api={drawingsUi} />
        {bar && (
          <div className="bg-background/80 pointer-events-none absolute top-1 left-2 z-10 flex max-w-[95%] flex-col md:max-w-[calc(50%-1rem)] gap-0.5 rounded px-1.5 py-1 text-xs backdrop-blur-sm">
            <div className="flex flex-wrap gap-x-3">
              <span className="font-semibold">
                {symbol} <span className="text-muted-foreground font-normal">{name}</span>
              </span>
              <span>A {num(bar.o, 2)}</span>
              <span>M {num(bar.h, 2)}</span>
              <span>m {num(bar.l, 2)}</span>
              <span>C {num(bar.c, 2)}</span>
              {prevBar && <span className={bar.c >= prevBar.c ? "text-green-600" : "text-red-600"}>{(((bar.c - prevBar.c) / prevBar.c) * 100).toLocaleString("es-ES", { signDisplay: "always", maximumFractionDigits: 2 })} %</span>}
              <span className="text-muted-foreground">Vol {bar.v.toLocaleString("es-ES", { maximumFractionDigits: 0 })}</span>
            </div>
            {readouts.length > 0 && (
              <div className="flex flex-wrap gap-x-3">
                {readouts.map((r) => (
                  <span key={r.id} title={r.hint} className={`${r.hint ? "pointer-events-auto cursor-help " : ""}${r.tone === "up" ? "text-green-600" : r.tone === "down" ? "text-red-600" : r.tone === "warn" ? "text-amber-600" : "text-muted-foreground"}`}>
                    {r.label} {r.value}
                    {r.hint ? " ⓘ" : ""}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
        {hud && <RiskHudPanel hud={hud} unit={kind === "stock" ? "$" : "$"} />}
        <div ref={containerRef} className="h-[640px] w-full" />
        {loading && <div className="text-muted-foreground absolute inset-0 grid place-items-center text-sm">Cargando velas…</div>}
        {failure && (
          <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-red-600">
            {failure}
          </div>
        )}
      </div>
      </div>
      {embedded ? null : listOpen ? (
        <div className="max-h-96 lg:relative lg:max-h-none lg:w-64 lg:shrink-0">
          <div className="h-full lg:absolute lg:inset-0">
            <WatchlistPanel current={symbol} state={state} items={watchlist} onCollapse={() => setListOpen(false)} />
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setListOpen(true)} title="Mostrar la lista de seguimiento" className="hover:bg-muted rounded-md border px-2 py-1.5 text-sm lg:self-start">
          <span aria-hidden>« </span>Lista
        </button>
      )}
      </div>
      <SourceBadge label={badge.label} fetchedAt={badge.fetchedAt} note={badge.note} live={badge.live} status={kind === "stock" ? `${TF_LABEL[state.tf]} · ${isIntraday(state.tf) ? "hora de Nueva York" : "cierre diario"}${state.ext && isIntraday(state.tf) ? " · con Pre/Post" : ""}` : `${TF_LABEL[state.tf]} · hora UTC`} />
      <p className="text-muted-foreground text-xs">Los indicadores y capas (SMC, AVWAP, Volume Profile, HUD) son una ayuda visual: no generan señales ni órdenes ni forman parte de la estrategia. Las bandas de regresión logarítmica son descriptivas: ajustan la muestra cargada. La atribución de TradingView del gráfico se mantiene activada.</p>
    </div>
  );
}
