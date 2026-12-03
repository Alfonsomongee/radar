import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IChartApi, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time, UTCTimestamp } from "lightweight-charts";

export type CaptureLineLabel = { price: number; text: string; color: string };

type MeasuredItem = CaptureLineLabel & { origY: number };

const PILL_H = 16;
const MIN_GAP = 19;

/** Capture-mode only primitive: draws non-overlapping right-side labels with leader ticks for active overlay lines. */
export class CaptureLineLabelsPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private items: CaptureLineLabel[] = [];
  private lastBarT: number | null = null;
  private hasVp = false;
  private measured: MeasuredItem[] = [];
  private xLast: number | null = null;
  private readonly view: IPrimitivePaneView;

  constructor() {
    this.view = {
      zOrder: () => "top",
      renderer: () => ({
        draw: (target: CanvasRenderingTarget2D) =>
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
            if (!this.measured.length) return;
            const W = mediaSize.width;
            const H = mediaSize.height;
            ctx.save();
            ctx.font = "600 11px system-ui, -apple-system, sans-serif";
            ctx.textBaseline = "middle";
            ctx.textAlign = "left";

            // Reserve space on the right for Volume Profile bars (22%) and its POC/VAH/VAL text when VP is active.
            const maxRightEdge = this.hasVp ? W * 0.78 - 115 : W - 8;
            const anchorX = this.xLast !== null ? this.xLast : W - 180;

            const sorted = [...this.measured].sort((a, b) => a.origY - b.origY);
            const ys: number[] = [];
            for (let i = 0; i < sorted.length; i++) {
              const cur = sorted[i] as MeasuredItem;
              let y = Math.max(12, Math.min(H - 12, cur.origY));
              if (i > 0) y = Math.max(y, (ys[i - 1] as number) + MIN_GAP);
              ys.push(y);
            }
            const lastIdx = ys.length - 1;
            if (lastIdx >= 0 && (ys[lastIdx] as number) > H - 12) {
              ys[lastIdx] = H - 12;
              for (let i = lastIdx - 1; i >= 0; i--) {
                ys[i] = Math.min(ys[i] as number, (ys[i + 1] as number) - MIN_GAP);
              }
              if ((ys[0] as number) < 12) ys[0] = 12;
            }

            for (let i = 0; i < sorted.length; i++) {
              const item = sorted[i] as MeasuredItem;
              const adjY = ys[i] as number;
              const tw = ctx.measureText(item.text).width;
              const pillW = tw + 18;
              const pillX = Math.max(8, Math.min(anchorX + 10, maxRightEdge - pillW));
              const pillY = adjY - PILL_H / 2;

              if (this.xLast !== null && pillX > this.xLast + 2) {
                ctx.save();
                ctx.strokeStyle = item.color;
                ctx.globalAlpha = 0.6;
                ctx.lineWidth = 1;
                ctx.setLineDash([2, 2]);
                ctx.beginPath();
                ctx.moveTo(this.xLast + 1, item.origY);
                ctx.lineTo(pillX, adjY);
                ctx.stroke();
                ctx.restore();
              }

              ctx.fillStyle = "rgba(9, 9, 11, 0.88)";
              ctx.strokeStyle = item.color;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.roundRect(pillX, pillY, pillW, PILL_H, 4);
              ctx.fill();
              ctx.save();
              ctx.globalAlpha = 0.75;
              ctx.stroke();
              ctx.restore();

              ctx.fillStyle = item.color;
              ctx.beginPath();
              ctx.arc(pillX + 7, adjY, 3, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = "#f4f4f5";
              ctx.fillText(item.text, pillX + 13, adjY + 0.5);
            }
            ctx.restore();
          }),
      }),
    };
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

  setLabels(items: CaptureLineLabel[], lastBarT: number | null, hasVp: boolean): void {
    this.items = items;
    this.lastBarT = lastBarT;
    this.hasVp = hasVp;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return [this.view];
  }

  updateAllViews(): void {
    this.measured = [];
    this.xLast = null;
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series || this.lastBarT === null) return;
    this.xLast = chart.timeScale().timeToCoordinate(this.lastBarT as UTCTimestamp);
    for (const item of this.items) {
      const y = series.priceToCoordinate(item.price);
      if (y !== null && Number.isFinite(y)) this.measured.push({ ...item, origY: y });
    }
  }
}
