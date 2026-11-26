import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import type { VolumeProfile } from "@/lib/charts/indicators/volume-profile";

// Volume Profile drawn as translucent horizontal bars on the right side of the pane, so the candles stay readable. POC, VAH and VAL are thin lines.
// High-volume nodes are stronger, low-volume nodes fainter, value-area rows are tinted. It only draws what it is given: the (throttled) recomputation
// on pan/zoom happens in the chart component.

const MAX_WIDTH = 0.22; // of the pane width

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private bars: { y0: number; y1: number; w: number; row: VolumeProfile["rows"][number] }[] = [];
  private lines: { y: number; label: string; color: string; dash: number[] }[] = [];
  private readonly view: IPrimitivePaneView;

  constructor(private profile: VolumeProfile | null = null) {
    this.view = {
      zOrder: () => "bottom",
      renderer: () => ({
        draw: (target: CanvasRenderingTarget2D) =>
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
            const right = mediaSize.width;
            const maxW = right * MAX_WIDTH;
            for (const b of this.bars) {
              const w = b.w * maxW;
              ctx.fillStyle = b.row.node === "hvn" ? "rgba(56,189,248,0.42)" : b.row.node === "lvn" ? "rgba(148,163,184,0.10)" : b.row.inValueArea ? "rgba(56,189,248,0.24)" : "rgba(148,163,184,0.18)";
              ctx.fillRect(right - w, Math.min(b.y0, b.y1) + 0.5, w, Math.max(1, Math.abs(b.y1 - b.y0) - 1));
            }
            ctx.font = "10px system-ui, sans-serif";
            ctx.textBaseline = "bottom";
            ctx.textAlign = "right";
            for (const l of this.lines) {
              ctx.strokeStyle = l.color;
              ctx.lineWidth = 1;
              ctx.setLineDash(l.dash);
              ctx.beginPath();
              ctx.moveTo(right - maxW, l.y);
              ctx.lineTo(right, l.y);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.fillStyle = l.color;
              ctx.fillText(l.label, right - maxW - 4, l.y + 4);
            }
            ctx.textAlign = "left";
          }),
      }),
    };
  }

  attached(p: SeriesAttachedParameter<Time>): void {
    this.series = p.series as ISeriesApi<SeriesType, Time>;
    this.requestUpdate = p.requestUpdate;
    p.requestUpdate();
  }

  detached(): void {
    this.series = null;
    this.requestUpdate = null;
  }

  setProfile(profile: VolumeProfile | null): void {
    this.profile = profile;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return [this.view];
  }

  updateAllViews(): void {
    this.bars = [];
    this.lines = [];
    const series = this.series;
    const p = this.profile;
    if (!series || !p) return;
    for (const row of p.rows) {
      const y0 = series.priceToCoordinate(row.hi);
      const y1 = series.priceToCoordinate(row.lo);
      if (y0 !== null && y1 !== null) this.bars.push({ y0, y1, w: row.volume / p.maxVolume, row });
    }
    const line = (price: number, label: string, color: string, dash: number[]) => {
      const y = series.priceToCoordinate(price);
      if (y !== null) this.lines.push({ y, label: `${label} ${price.toLocaleString("es-ES", { maximumFractionDigits: 2 })}`, color, dash });
    };
    line(p.poc, "POC", "#f59e0b", []);
    line(p.vah, "VAH", "#38bdf8", [3, 3]);
    line(p.val, "VAL", "#38bdf8", [3, 3]);
  }
}

