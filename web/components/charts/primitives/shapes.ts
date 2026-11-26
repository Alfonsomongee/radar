import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { Shape } from "@/lib/charts/shapes";
import type { IChartApi, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time, UTCTimestamp } from "lightweight-charts";

// Boxes and horizontal lines (type `Shape`, built by lib/charts/shapes.ts) in time/price coordinates (SMC structure, fair value gaps, order blocks, liquidity sweeps). A series primitive: it is
// drawn on the pane canvas, follows pan and zoom, and never touches the data. `t1: null` extends the shape to the right edge of the pane.

type Drawn = { kind: "box"; x0: number; x1: number; y0: number; y1: number; s: Extract<Shape, { kind: "box" }> } | { kind: "line"; x0: number; x1: number; y: number; s: Extract<Shape, { kind: "line" }> };

export class ShapesPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private drawn: Drawn[] = [];
  private readonly views: IPrimitivePaneView[];

  constructor(private shapes: Shape[] = []) {
    const draw = (layer: "box" | "line") => (target: CanvasRenderingTarget2D) =>
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        ctx.font = "10px system-ui, sans-serif";
        ctx.textBaseline = "top";
        for (const d of this.drawn) {
          if (d.kind !== layer) continue;
          const right = d.x1 === Infinity ? mediaSize.width : Math.min(d.x1, mediaSize.width);
          const left = Math.max(0, d.x0);
          if (right <= left) continue;
          if (d.kind === "box") {
            const top = Math.min(d.y0, d.y1);
            const h = Math.abs(d.y1 - d.y0);
            ctx.fillStyle = d.s.fill;
            ctx.fillRect(left, top, right - left, h);
            if (d.s.stroke) {
              ctx.strokeStyle = d.s.stroke;
              ctx.lineWidth = 1;
              ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, Math.max(0, h - 1));
            }
            if (d.s.label) {
              ctx.fillStyle = d.s.labelColor ?? d.s.stroke ?? "#94a3b8";
              ctx.fillText(d.s.label, left + 4, top + 2);
            }
          } else {
            ctx.strokeStyle = d.s.color;
            ctx.lineWidth = d.s.width ?? 1;
            ctx.setLineDash(d.s.dash ?? []);
            ctx.beginPath();
            ctx.moveTo(left, d.y);
            ctx.lineTo(right, d.y);
            ctx.stroke();
            ctx.setLineDash([]);
            if (d.s.label) {
              ctx.fillStyle = d.s.color;
              ctx.fillText(d.s.label, left + 4, d.y - 12);
            }
          }
        }
      });
    this.views = [
      { zOrder: () => "bottom", renderer: () => ({ draw: draw("box") }) },
      { zOrder: () => "top", renderer: () => ({ draw: draw("line") }) },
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

  setShapes(shapes: Shape[]): void {
    this.shapes = shapes;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return this.views;
  }

  updateAllViews(): void {
    this.drawn = [];
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return;
    const ts = chart.timeScale();
    for (const s of this.shapes) {
      const x0 = ts.timeToCoordinate(s.t0 as UTCTimestamp);
      const x1 = s.t1 === null ? Infinity : ts.timeToCoordinate(s.t1 as UTCTimestamp);
      if (x0 === null || x1 === null) continue;
      if (s.kind === "box") {
        const y0 = series.priceToCoordinate(s.top);
        const y1 = series.priceToCoordinate(s.bottom);
        if (y0 !== null && y1 !== null) this.drawn.push({ kind: "box", x0, x1, y0, y1, s });
      } else {
        const y = series.priceToCoordinate(s.price);
        if (y !== null) this.drawn.push({ kind: "line", x0, x1, y, s });
      }
    }
  }
}
