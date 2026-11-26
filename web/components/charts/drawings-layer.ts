import { barEdges } from "@/lib/charts/frvp";
import { type Drawing, hitTest, movePart, type OhlcField, pointerPoint, translateDrawing } from "@/lib/charts/drawings";
import type { Bar } from "@/lib/charts/types";
import type { IChartApi, ISeriesApi, MouseEventParams, Time } from "lightweight-charts";
import { DrawingsPrimitive } from "./primitives/drawings";
import type { DrawingsApi } from "./use-drawings";

// Wires the drawing tools to a chart (ADR-0018 §C2): placing points with the active tool (through the chart's own click, so a pan is never mistaken for a click),
// selecting and dragging drawings with the cursor tool (pointer handlers in the capture phase, so the chart does not pan while a drawing is dragged), the OHLC
// magnet (toggle or Shift) with its ring, and the rubber-band preview of a two-click drawing. State lives in React (`useDrawings`); this module only reads the
// latest api through `getApi` and tells the primitive what to paint.

type Pointer = { x: number; y: number };
type Drag = { id: string; part: "a" | "b" | "body"; base: Drawing[]; orig: Drawing; startLogical: number; startPrice: number; last: Drawing; moved: boolean };

export function attachDrawingsLayer(o: { chart: IChartApi; series: ISeriesApi<"Candlestick", Time>; el: HTMLElement; getApi: () => DrawingsApi; getBars: () => Bar[]; handleFill: string; log: boolean; endStamped: boolean }): { sync: () => void; destroy: () => void } {
  const { chart, series, el } = o;
  const prim = new DrawingsPrimitive();
  series.attachPrimitive(prim);
  let pointer: Pointer | null = null;
  let drag: Drag | null = null;
  let raf = 0;
  let dragRaf = 0;

  const magnetOn = (api: DrawingsApi) => api.magnet || api.shiftRef.current;
  const dataAt = (p: Pointer): { logical: number; price: number } | null => {
    const logical = chart.timeScale().coordinateToLogical(p.x);
    const price = series.coordinateToPrice(p.y);
    return logical === null || price === null ? null : { logical, price };
  };
  const local = (e: { clientX: number; clientY: number }): Pointer => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const inPricePane = (p: Pointer) => p.x >= 0 && p.x <= chart.timeScale().width() && p.y >= 0 && p.y <= (chart.panes()[0]?.getHeight() ?? 0);

  const paint = () => {
    raf = 0;
    const api = o.getApi();
    const bars = o.getBars();
    let preview: Drawing | null = null;
    let snap: { t: number; p: number; field: OhlcField } | null = null;
    const here = pointer && inPricePane(pointer) ? dataAt(pointer) : null;
    const placing = api.tool !== "cursor" || drag !== null;
    if (here && placing) {
      const pt = pointerPoint(bars, here.logical, here.price, magnetOn(api));
      if (pt?.field) snap = { t: pt.t, p: pt.p, field: pt.field };
      if (pt && api.pending && (api.tool === "trend" || api.tool === "rect" || api.tool === "fib" || api.tool === "frvp")) {
        preview =
          api.tool === "trend"
            ? { id: "preview", kind: "trend", color: api.color, a: api.pending, b: pt, ray: false }
            : api.tool === "fib"
              ? { id: "preview", kind: "fib", color: api.color, a: api.pending, b: pt, extendRight: false, reversed: false, showExtensions: false }
              : api.tool === "frvp"
                ? { id: "preview", kind: "frvp", color: api.color, t0: Math.min(api.pending.t, pt.t), t1: Math.max(api.pending.t, pt.t), ...barEdges(bars, o.endStamped), extendPoc: false }
                : { id: "preview", kind: "rect", color: api.color, a: api.pending, b: pt, extend: false };
      }
    }
    prim.setView({ bars, drawings: api.list, selectedId: api.selectedId, preview, snap, handleFill: o.handleFill, log: o.log, endStamped: o.endStamped });
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(paint);
  };

  // ---- placing points with the active tool ----
  const onClick = (param: MouseEventParams<Time>) => {
    const api = o.getApi();
    if (api.tool === "cursor" || !param.point || param.paneIndex !== 0 || param.logical === undefined) return;
    const price = series.coordinateToPrice(param.point.y);
    if (price === null) return;
    const pt = pointerPoint(o.getBars(), param.logical, price, magnetOn(api));
    if (pt) api.place({ t: pt.t, p: pt.p }, barEdges(o.getBars(), o.endStamped));
  };
  chart.subscribeClick(onClick);

  // ---- selecting and dragging (cursor tool) ----
  const setChartInteraction = (on: boolean) => chart.applyOptions({ handleScroll: on, handleScale: on });
  const startDrag = (e: { clientX: number; clientY: number; button?: number }, ev: Event) => {
    if (drag) {
      ev.stopImmediatePropagation(); // the compatibility mouse / touch event of a drag that already started
      return;
    }
    const api = o.getApi();
    if (api.tool !== "cursor" || (e.button !== undefined && e.button !== 0)) return;
    const p = local(e);
    if (!inPricePane(p)) return;
    const proj = prim.projector();
    if (!proj) return;
    const hit = hitTest(api.list, api.selectedId, p.x, p.y, proj);
    if (!hit) {
      if (api.selectedId) api.select(null);
      return;
    }
    const orig = api.list.find((d) => d.id === hit.id);
    const d = dataAt(p);
    if (!orig || !d) return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
    api.select(hit.id);
    drag = { id: hit.id, part: hit.part, base: api.list, orig, startLogical: d.logical, startPrice: d.price, last: orig, moved: false };
    setChartInteraction(false);
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
  };
  const onDragMove = (e: PointerEvent) => {
    if (!drag) return;
    const api = o.getApi();
    pointer = local(e);
    const d = dataAt(pointer);
    if (!d) return;
    const bars = o.getBars();
    const next = drag.part === "body" ? translateDrawing(drag.orig, Math.round(d.logical - drag.startLogical), d.price - drag.startPrice, bars) : (() => {
      const pt = pointerPoint(bars, d.logical, d.price, magnetOn(api));
      return pt ? movePart(drag.orig, drag.part, { t: pt.t, p: pt.p }, barEdges(bars, o.endStamped)) : drag.orig;
    })();
    drag.last = next;
    drag.moved = true;
    // One React update per animation frame while dragging (a profile block is recomputed from it): the pointer events in between only refresh `drag.last`.
    if (!dragRaf) {
      dragRaf = requestAnimationFrame(() => {
        dragRaf = 0;
        if (drag) o.getApi().drag(drag.last);
      });
    }
    schedule();
  };
  const onDragEnd = (e: PointerEvent) => {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", onDragEnd);
    window.removeEventListener("pointercancel", onDragEnd);
    const d = drag;
    drag = null;
    if (dragRaf) {
      cancelAnimationFrame(dragRaf);
      dragRaf = 0;
    }
    setChartInteraction(true);
    if (!d) return;
    const api = o.getApi();
    if (d.moved && e.type !== "pointercancel") api.finish(d.last, d.base);
    else api.cancel();
    schedule();
  };
  const down = (e: Event) => startDrag(e as PointerEvent, e);
  const touch = (e: Event) => {
    const t = (e as TouchEvent).touches[0];
    if (t) startDrag({ clientX: t.clientX, clientY: t.clientY }, e);
  };
  el.addEventListener("pointerdown", down, true);
  el.addEventListener("mousedown", down, true);
  el.addEventListener("touchstart", touch, { capture: true, passive: false });

  // ---- hover: cursor shape, magnet ring and rubber band follow the pointer ----
  const onMove = (e: PointerEvent) => {
    pointer = local(e);
    const api = o.getApi();
    if (!drag) {
      if (api.tool !== "cursor") el.style.cursor = "crosshair";
      else {
        const proj = prim.projector();
        const hit = proj && inPricePane(pointer) ? hitTest(api.list, api.selectedId, pointer.x, pointer.y, proj) : null;
        el.style.cursor = hit ? (hit.part === "body" ? "pointer" : "grab") : "";
      }
    }
    if (api.tool !== "cursor" || drag) schedule();
  };
  const onLeave = () => {
    pointer = null;
    schedule();
  };
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerleave", onLeave);

  return {
    sync: schedule,
    destroy: () => {
      if (raf) cancelAnimationFrame(raf);
      if (dragRaf) cancelAnimationFrame(dragRaf);
      chart.unsubscribeClick(onClick);
      el.removeEventListener("pointerdown", down, true);
      el.removeEventListener("mousedown", down, true);
      el.removeEventListener("touchstart", touch, true);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragEnd);
      window.removeEventListener("pointercancel", onDragEnd);
      el.style.cursor = "";
    },
  };
}

