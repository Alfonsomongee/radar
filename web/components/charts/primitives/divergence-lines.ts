import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IChartApi, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";
import type { CipherBDivergence, DivergenceType } from "@/lib/charts/indicators/cipherB";

// Divergence segments of the Cipher B panel (block E1): a line between the two WT2 pivots of each divergence, drawn on the pane canvas of the series it is attached
// to (WT2), so the price pane stays clean. Regular divergences are solid (green bullish, red bearish), hidden ones dashed and lighter. It only draws what it is
// given; pivot positions come from bar indexes (logical coordinates), so it follows pan and zoom and never needs a time lookup.

const STYLE: Record<DivergenceType, { color: string; dash: number[]; width: number; label: string }> = {
  REG_BULL: { color: "#22c55e", dash: [], width: 2, label: "Div+" },
  REG_BEAR: { color: "#ef4444", dash: [], width: 2, label: "Div−" },
  HID_BULL: { color: "rgba(34,197,94,0.75)", dash: [4, 3], width: 1.5, label: "Oc+" },
  HID_BEAR: { color: "rgba(239,68,68,0.75)", dash: [4, 3], width: 1.5, label: "Oc−" },
};

type Seg = { x1: number; y1: number; x2: number; y2: number; type: DivergenceType };

export class DivergenceLinesPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private list: readonly CipherBDivergence[] = [];
  private segs: Seg[] = [];
  private readonly view: IPrimitivePaneView;

  constructor() {
    this.view = {
      zOrder: () => "top",
      renderer: () => ({
        draw: (target: CanvasRenderingTarget2D) =>
          target.useMediaCoordinateSpace(({ context: ctx }) => {
            ctx.font = "10px system-ui, sans-serif";
            ctx.textBaseline = "bottom";
            for (const s of this.segs) {
              const st = STYLE[s.type];
              ctx.save();
              ctx.strokeStyle = st.color;
              ctx.fillStyle = st.color;
              ctx.lineWidth = st.width;
              ctx.setLineDash(st.dash);
              ctx.beginPath();
              ctx.moveTo(s.x1, s.y1);
              ctx.lineTo(s.x2, s.y2);
              ctx.stroke();
              ctx.setLineDash([]);
              for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]] as const) {
                ctx.beginPath();
                ctx.arc(x, y, 2.5, 0, Math.PI * 2);
                ctx.fill();
              }
              const bull = s.type.endsWith("BULL");
              ctx.fillText(st.label, s.x2 + 4, bull ? s.y2 + 14 : s.y2 - 2);
              ctx.restore();
            }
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

  setDivergences(list: readonly CipherBDivergence[]): void {
    this.list = list;
    this.requestUpdate?.();
  }

  paneViews(): IPrimitivePaneView[] {
    return [this.view];
  }

  updateAllViews(): void {
    this.segs = [];
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return;
    const ts = chart.timeScale();
    for (const d of this.list) {
      const x1 = ts.logicalToCoordinate(d.p1Index as Logical);
      const x2 = ts.logicalToCoordinate(d.p2Index as Logical);
      const y1 = series.priceToCoordinate(d.p1Value);
      const y2 = series.priceToCoordinate(d.p2Value);
      if (x1 !== null && x2 !== null && y1 !== null && y2 !== null) this.segs.push({ x1, y1, x2, y2, type: d.type });
    }
  }
}
