import type { CanvasRenderingTarget2D } from "fancy-canvas";
import { DRAWING_COLORS, type Drawing, indexOfTime, type OhlcField, priceLabel, type Projector, rangeLabel, rectScreen, trendScreen } from "@/lib/charts/drawings";
import { fibLabel, fibScreen, goldenPocket } from "@/lib/charts/fibonacci";
import { FRVP_WIDTH_SHARE, type FrvpResult, frvpCompute, frvpLabel, frvpScreen } from "@/lib/charts/frvp";
import type { Bar } from "@/lib/charts/types";
import type { IChartApi, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";

// Canvas rendering of the user's drawings (ADR-0018 §C2): horizontal lines (with a price label on the right axis), trend lines / rays and zone blocks, plus the
// selection handles, the rubber-band preview while placing the second point and the magnet ring. A series primitive in the pattern of `ShapesPrimitive`:
// it follows pan and zoom, is drawn on the pane canvas and never touches the data. Times are mapped to the nearest loaded bar (`indexOfTime`), so a drawing made
// on another timeframe always has a place; the horizontal coordinate comes from the logical index, which never returns null.

export type DrawingsView = {
  bars: readonly Bar[];
  drawings: readonly Drawing[];
  selectedId: string | null;
  /** The drawing being placed (first point fixed, second following the pointer). */
  preview: Drawing | null;
  /** Magnet marker: where the pointer got snapped. */
  snap: { t: number; p: number; field: OhlcField } | null;
  /** Colours follow the theme. */
  handleFill: string;
  /** The price scale is logarithmic: Fibonacci levels are then computed in log space. */
  log: boolean;
  /** The loaded bars are stamped at the END of their period (stock 1W / 1M / 3M): a profile block needs it to know which bars a date range covers. */
  endStamped: boolean;
};

const hexA = (hex: string, a: number): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const FIELD_LETTER: Record<OhlcField, string> = { o: "A", h: "M", l: "m", c: "C" }; // apertura, máximo, mínimo, cierre

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private view: DrawingsView = { bars: [], drawings: [], selectedId: null, preview: null, snap: null, handleFill: "#ffffff", log: false, endStamped: false };
  private axis: ISeriesPrimitiveAxisView[] = [];
  /** Profiles of the fixed-range blocks: recomputed only when the range or the loaded bars change (at most once per frame while one is dragged). */
  private frvpNow = new Map<string, FrvpResult | null>();
  private readonly frvpCache = new Map<string, { key: string; res: FrvpResult | null }>();
  private readonly views: IPrimitivePaneView[];

  constructor() {
    this.views = [
      {
        zOrder: () => "top",
        renderer: () => ({
          draw: (target: CanvasRenderingTarget2D) =>
            target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
              const proj = this.projector(mediaSize.width);
              if (!proj) return;
              ctx.font = "10px system-ui, sans-serif";
              ctx.textBaseline = "top";
              for (const d of this.view.drawings) this.paint(ctx, d, proj, d.id === this.view.selectedId, false);
              if (this.view.preview) this.paint(ctx, this.view.preview, proj, false, true);
              const s = this.view.snap;
              if (s) {
                const x = proj.x(s.t);
                const y = proj.y(s.p);
                if (Number.isFinite(x) && Number.isFinite(y)) {
                  ctx.strokeStyle = "#f59e0b";
                  ctx.fillStyle = "rgba(245,158,11,0.25)";
                  ctx.lineWidth = 1.5;
                  ctx.beginPath();
                  ctx.arc(x, y, 6, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.stroke();
                  ctx.fillStyle = "#f59e0b";
                  ctx.fillText(FIELD_LETTER[s.field], x + 9, y - 5);
                }
              }
            }),
        }),
      },
    ];
  }

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<SeriesType, Time>;
    this.requestUpdate = p.requestUpdate;
    p.requestUpdate();
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  setView(view: DrawingsView): void {
    this.view = view;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return this.views;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.axis;
  }

  /** Data -> pane pixels, or null when the chart is gone. `width` defaults to the plot width (hit-testing outside a draw call). */
  projector(width?: number): Projector | null {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return null;
    const bars = this.view.bars;
    const ts = chart.timeScale();
    return {
      width: width ?? ts.width(),
      log: this.view.log,
      bars,
      endStamped: this.view.endStamped,
      x: (t) => {
        const i = indexOfTime(bars, t);
        const x = i === null ? null : ts.logicalToCoordinate(i as Logical);
        return x === null ? Number.NaN : x;
      },
      y: (p) => series.priceToCoordinate(p) ?? Number.NaN,
    };
  }

  /** Profile of a block for the loaded bars, cached by (range, bars). */
  private profileOf(d: Extract<Drawing, { kind: "frvp" }>): FrvpResult | null {
    const bars = this.view.bars;
    const last = bars[bars.length - 1];
    const key = `${d.t0}|${d.t1}|${d.pre}|${d.post}|${this.view.endStamped}|${bars.length}|${bars[0]?.t}|${last?.t}|${last?.c}|${last?.v}`;
    const hit = this.frvpCache.get(d.id);
    if (hit && hit.key === key) return hit.res;
    const res = frvpCompute(bars, d, this.view.endStamped);
    this.frvpCache.set(d.id, { key, res });
    return res;
  }

  updateAllViews(): void {
    const proj = this.projector();
    this.axis = [];
    this.frvpNow = new Map();
    const alive = new Set<string>();
    for (const d of [...this.view.drawings, ...(this.view.preview ? [this.view.preview] : [])]) {
      if (d.kind !== "frvp") continue;
      alive.add(d.id);
      this.frvpNow.set(d.id, this.profileOf(d));
    }
    for (const id of this.frvpCache.keys()) if (!alive.has(id)) this.frvpCache.delete(id);
    if (!proj) return;
    for (const d of this.view.drawings) {
      if (d.kind !== "hline") continue;
      const y = proj.y(d.p);
      if (!Number.isFinite(y)) continue;
      const color = DRAWING_COLORS[d.color];
      this.axis.push({ coordinate: () => y, text: () => priceLabel(d.p), textColor: () => "#ffffff", backColor: () => color });
    }
  }

  /** Fixed-range profile: translucent block, histogram anchored on the left edge (about a third of the width), POC line (extendable to the right edge) and the VAH / VAL lines. */
  private paintFrvp(ctx: CanvasRenderingContext2D, d: Extract<Drawing, { kind: "frvp" }>, proj: Projector, selected: boolean, preview: boolean): void {
    const res = this.frvpNow.get(d.id);
    if (!res) return;
    const s = frvpScreen(d, proj, { low: res.low, high: res.high });
    if (!s) return;
    const color = DRAWING_COLORS[d.color];
    const k = preview ? 0.7 : 1;
    const w = s.right - s.left;
    const h = s.bottom - s.top;
    const maxW = w * FRVP_WIDTH_SHARE;
    ctx.fillStyle = hexA(color, 0.05 * k);
    ctx.fillRect(s.left, s.top, w, h);
    const p = res.profile;
    for (const row of p.rows) {
      const y0 = proj.y(row.hi);
      const y1 = proj.y(row.lo);
      if (!Number.isFinite(y0) || !Number.isFinite(y1)) continue;
      const a = row.node === "hvn" ? 0.6 : row.node === "lvn" ? 0.14 : row.inValueArea ? 0.36 : 0.2;
      ctx.fillStyle = hexA(color, a * k);
      ctx.fillRect(s.left, Math.min(y0, y1) + 0.5, (row.volume / p.maxVolume) * maxW, Math.max(1, Math.abs(y1 - y0) - 1));
    }
    if (preview) ctx.setLineDash([5, 4]);
    ctx.strokeStyle = hexA(color, 0.55 * k);
    ctx.lineWidth = selected ? 2 : 1;
    ctx.strokeRect(s.left + 0.5, s.top + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = hexA("#38bdf8", 0.75 * k);
    const lines: { name: "VAH" | "VAL"; price: number }[] = [{ name: "VAH", price: p.vah }, { name: "VAL", price: p.val }];
    for (const l of lines) {
      const y = proj.y(l.price);
      if (!Number.isFinite(y)) continue;
      ctx.beginPath();
      ctx.moveTo(s.left, y);
      ctx.lineTo(s.right, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const yPoc = proj.y(p.poc);
    if (Number.isFinite(yPoc)) {
      ctx.strokeStyle = hexA("#f59e0b", k);
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(s.left, yPoc);
      ctx.lineTo(s.pocRight, yPoc);
      ctx.stroke();
    }
    if (w >= 90) {
      ctx.textAlign = "right";
      ctx.fillStyle = hexA("#38bdf8", 0.95);
      const yh = proj.y(p.vah);
      const yl = proj.y(p.val);
      if (Number.isFinite(yh)) ctx.fillText(frvpLabel("VAH", p.vah), s.right - 4, yh - 12);
      if (Number.isFinite(yl)) ctx.fillText(frvpLabel("VAL", p.val), s.right - 4, yl + 2);
      if (Number.isFinite(yPoc)) {
        ctx.fillStyle = hexA("#f59e0b", 1);
        ctx.fillText(frvpLabel("POC", p.poc), s.right - 4, yPoc - 12);
      }
    }
  }

  private paint(ctx: CanvasRenderingContext2D, d: Drawing, proj: Projector, selected: boolean, preview: boolean): void {
    const color = DRAWING_COLORS[d.color];
    const alpha = preview ? 0.7 : 1;
    ctx.save();
    ctx.lineJoin = "round";
    if (preview) ctx.setLineDash([5, 4]);
    if (d.kind === "hline") {
      const y = proj.y(d.p);
      if (Number.isFinite(y)) {
        ctx.strokeStyle = hexA(color, alpha);
        ctx.lineWidth = selected ? 2.5 : 1.5;
        if (d.dashed) ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(proj.width, y);
        ctx.stroke();
      }
    } else if (d.kind === "trend") {
      const s = trendScreen(d, proj);
      if ([s.x1, s.y1, s.x2, s.y2].every(Number.isFinite)) {
        ctx.strokeStyle = hexA(color, alpha);
        ctx.lineWidth = selected ? 2.5 : 1.75;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
      }
    } else if (d.kind === "fib") {
      const s = fibScreen(d, proj);
      if ([s.left, s.right].every(Number.isFinite)) {
        const gp = goldenPocket(d, proj);
        if (gp) {
          ctx.fillStyle = `rgba(245,158,11,${preview ? 0.1 : 0.17})`; // golden pocket 0.618 - 0.65
          ctx.fillRect(s.left, gp.top, s.right - s.left, gp.bottom - gp.top);
        }
        if ([s.xa, s.ya, s.xb, s.yb].every(Number.isFinite)) {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = hexA(color, 0.55 * alpha);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(s.xa, s.ya);
          ctx.lineTo(s.xb, s.yb);
          ctx.stroke();
        }
        for (const l of s.lines) {
          if (!Number.isFinite(l.y)) continue;
          ctx.setLineDash(preview ? [5, 4] : l.extension ? [2, 3] : []);
          ctx.strokeStyle = hexA(color, (l.extension ? 0.7 : l.level === 0 || l.level === 1 ? 1 : 0.8) * alpha);
          ctx.lineWidth = selected ? 2 : 1.25;
          ctx.beginPath();
          ctx.moveTo(s.left, l.y);
          ctx.lineTo(s.right, l.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = hexA(color, 0.95);
          ctx.fillText(fibLabel(l.level, l.price), Math.max(s.left, 0) + 4, l.y - 12);
        }
      }
    } else if (d.kind === "frvp") {
      this.paintFrvp(ctx, d, proj, selected, preview);
    } else {
      const r = rectScreen(d, proj);
      if ([r.left, r.right, r.top, r.bottom].every(Number.isFinite)) {
        ctx.fillStyle = hexA(color, preview ? 0.1 : 0.14);
        ctx.fillRect(r.left, r.top, r.right - r.left, r.bottom - r.top);
        ctx.strokeStyle = hexA(color, 0.85 * alpha);
        ctx.lineWidth = selected ? 2 : 1;
        ctx.strokeRect(r.left + 0.5, r.top + 0.5, Math.max(0, r.right - r.left - 1), Math.max(0, r.bottom - r.top - 1));
        ctx.setLineDash([]);
        ctx.fillStyle = hexA(color, 0.95);
        ctx.fillText(rangeLabel(d.a.p, d.b.p), Math.max(r.left, 0) + 4, r.top + 3);
      }
    }
    ctx.restore();
    if (selected && d.kind === "frvp") {
      const res = this.frvpNow.get(d.id);
      const s = res ? frvpScreen(d, proj, { low: res.low, high: res.high }) : null;
      if (s) {
        for (const x of [s.left, s.right]) {
          const y = (s.top + s.bottom) / 2;
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, Math.PI * 2);
          ctx.fillStyle = this.view.handleFill;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }
    } else if (selected && d.kind !== "hline" && d.kind !== "frvp") {
      for (const pt of [d.a, d.b]) {
        const x = proj.x(pt.t);
        const y = proj.y(pt.p);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fillStyle = this.view.handleFill;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    }
  }
}
