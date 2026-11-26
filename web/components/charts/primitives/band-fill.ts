import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IChartApi, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time, UTCTimestamp } from "lightweight-charts";

// Filled area between two lines (Bollinger band, Gaussian Channel). lightweight-charts has no "fill between" series, so this is a
// series primitive drawn on the pane canvas below the candles. Each segment takes the colour of its end point (green/red by slope).

export type BandPoint = { t: number; upper: number | null; lower: number | null; color: string };
type Quad = { x0: number; x1: number; u0: number; u1: number; l0: number; l1: number; color: string };

export class BandFillPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private quads: Quad[] = [];
  private readonly view: IPrimitivePaneView;

  constructor(private points: BandPoint[]) {
    this.view = {
      zOrder: () => "bottom",
      renderer: () => ({
        draw: (target: CanvasRenderingTarget2D) =>
          target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
            for (const q of this.quads) {
              ctx.fillStyle = q.color;
              ctx.beginPath();
              ctx.moveTo(q.x0 * hr, q.u0 * vr);
              ctx.lineTo(q.x1 * hr, q.u1 * vr);
              ctx.lineTo(q.x1 * hr, q.l1 * vr);
              ctx.lineTo(q.x0 * hr, q.l0 * vr);
              ctx.closePath();
              ctx.fill();
            }
          }),
      }),
    };
  }

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<SeriesType, Time>;
    this.requestUpdate = p.requestUpdate;
    p.requestUpdate(); // attaching does not repaint by itself
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  setPoints(points: BandPoint[]): void {
    this.points = points;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return [this.view];
  }

  updateAllViews(): void {
    this.quads = [];
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    const pts = this.points;
    const from = range ? Math.max(1, Math.floor(range.from) - 1) : 1;
    const to = range ? Math.min(pts.length - 1, Math.ceil(range.to) + 1) : pts.length - 1;
    for (let i = from; i <= to; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b || a.upper === null || a.lower === null || b.upper === null || b.lower === null) continue;
      const x0 = ts.timeToCoordinate(a.t as UTCTimestamp);
      const x1 = ts.timeToCoordinate(b.t as UTCTimestamp);
      const u0 = series.priceToCoordinate(a.upper);
      const u1 = series.priceToCoordinate(b.upper);
      const l0 = series.priceToCoordinate(a.lower);
      const l1 = series.priceToCoordinate(b.lower);
      if (x0 === null || x1 === null || u0 === null || u1 === null || l0 === null || l1 === null) continue;
      this.quads.push({ x0, x1, u0, u1, l0, l1, color: b.color });
    }
  }
}
