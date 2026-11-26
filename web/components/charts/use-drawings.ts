"use client";

import { type MutableRefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { addDrawing, type ColorId, type Drawing, nextDrawingId, type Point, popHistory, pushHistory, removeDrawing, replaceDrawing } from "@/lib/charts/drawings";
import { getDrawings, NO_DRAWINGS, setDrawings, subscribeDrawings } from "./drawings-store";

export type Tool = "cursor" | "hline" | "trend" | "rect" | "fib" | "frvp";

export type DrawingsApi = {
  list: Drawing[];
  selectedId: string | null;
  selected: Drawing | null;
  tool: Tool;
  magnet: boolean;
  color: ColorId;
  /** First point of a two-click tool, waiting for the second. */
  pending: Point | null;
  canUndo: boolean;
  /** True while Shift is held: it switches the OHLC magnet on temporarily. */
  shiftRef: MutableRefObject<boolean>;
  setTool: (t: Tool) => void;
  toggleMagnet: () => void;
  setColor: (c: ColorId) => void;
  select: (id: string | null) => void;
  /** A click with the current tool: places a line (1 click) or the first / second point of a trend line or block (2 clicks). `edge` = how far a bar of the loaded timeframe reaches
   * before / after its stamp (`barEdges`): a fixed-range profile remembers it so its range covers the whole first and last bars on any timeframe. */
  place: (pt: Point, edge?: { pre: number; post: number }) => void;
  /** Dragging an existing drawing: `drag` shows it moving, `finish(final, base)` stores it as ONE undoable step, `cancel` drops it. */
  drag: (next: Drawing) => void;
  finish: (final: Drawing, base: Drawing[]) => void;
  cancel: () => void;
  /** Edits of the selected drawing (ray, extend right, dashed, colour...). */
  patchSelected: (fn: (d: Drawing) => Drawing) => void;
  deleteSelected: () => void;
  clearAll: () => void;
  undo: () => void;
  escape: () => void;
};

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

/** State of the drawing tools: the stored drawings (per symbol, `localStorage`), the selection, the active tool, the magnet, the colour and a bounded undo history.
 * React local state only (no global store library); the keyboard shortcuts are Esc (back to the cursor), Delete / Backspace (delete the selected drawing),
 * Ctrl/Cmd+Z (undo) and Shift (magnet while held). */
export function useDrawings(symbol: string): DrawingsApi {
  const stored = useSyncExternalStore(
    subscribeDrawings,
    () => getDrawings(symbol),
    () => NO_DRAWINGS,
  );
  const [live, setLive] = useState<Drawing[] | null>(null);
  const [past, setPast] = useState<Drawing[][]>([]);
  const [tool, setToolState] = useState<Tool>("cursor");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Point | null>(null);
  const [magnet, setMagnet] = useState(false);
  const [color, setColorState] = useState<ColorId>("blue");
  const shiftRef = useRef(false);
  const list = live ?? stored;
  const selected = list.find((d) => d.id === selectedId) ?? null;

  const commit = useCallback(
    (next: Drawing[], base: Drawing[]) => {
      setPast((p) => pushHistory(p, base));
      setDrawings(symbol, next);
    },
    [symbol],
  );
  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setPending(null);
  }, []);
  const place = useCallback(
    (pt: Point, edge?: { pre: number; post: number }) => {
      if (tool === "cursor") return;
      const id = nextDrawingId(stored);
      if (tool === "hline") {
        commit(addDrawing(stored, { id, kind: "hline", color, p: pt.p, dashed: false }), stored);
      } else if (!pending) {
        setPending(pt);
        return;
      } else {
        if (tool === "frvp" ? pending.t === pt.t : pending.t === pt.t && pending.p === pt.p) return; // zero-size: wait for a real second point
        const next: Drawing =
          tool === "trend"
            ? { id, kind: "trend", color, a: pending, b: pt, ray: false }
            : tool === "fib"
              ? { id, kind: "fib", color, a: pending, b: pt, extendRight: false, reversed: false, showExtensions: false }
              : tool === "frvp"
                ? { id, kind: "frvp", color, t0: Math.min(pending.t, pt.t), t1: Math.max(pending.t, pt.t), pre: edge?.pre ?? 0, post: edge?.post ?? 0, extendPoc: false }
                : { id, kind: "rect", color, a: pending, b: pt, extend: false };
        commit(addDrawing(stored, next), stored);
      }
      setPending(null);
      setSelectedId(id);
      setToolState("cursor");
    },
    [tool, pending, stored, color, commit],
  );
  const patchSelected = useCallback(
    (fn: (d: Drawing) => Drawing) => {
      const cur = stored.find((d) => d.id === selectedId);
      if (cur) commit(replaceDrawing(stored, fn(cur)), stored);
    },
    [stored, selectedId, commit],
  );
  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    commit(removeDrawing(stored, selectedId), stored);
    setSelectedId(null);
  }, [selectedId, stored, commit]);
  const clearAll = useCallback(() => {
    if (!stored.length) return;
    commit([], stored);
    setSelectedId(null);
    setPending(null);
  }, [stored, commit]);
  const undo = useCallback(() => {
    const r = popHistory(past);
    if (r.restored === null) return;
    setPast(r.past);
    setDrawings(symbol, r.restored);
    setSelectedId((id) => (id && r.restored?.some((d) => d.id === id) ? id : null));
  }, [past, symbol]);
  const escape = useCallback(() => {
    if (pending) setPending(null);
    else if (tool !== "cursor") setToolState("cursor");
    else setSelectedId(null);
  }, [pending, tool]);
  const setColor = useCallback(
    (c: ColorId) => {
      setColorState(c);
      const cur = stored.find((d) => d.id === selectedId);
      if (cur && cur.color !== c) commit(replaceDrawing(stored, { ...cur, color: c }), stored);
    },
    [stored, selectedId, commit],
  );

  const api: DrawingsApi = {
    list,
    selectedId,
    selected,
    tool,
    magnet,
    color,
    pending,
    canUndo: past.length > 0,
    shiftRef,
    setTool,
    toggleMagnet: () => setMagnet((m) => !m),
    setColor,
    select: setSelectedId,
    place,
    drag: (next) => setLive(replaceDrawing(live ?? stored, next)),
    finish: (final, base) => {
      commit(replaceDrawing(base, final), base);
      setLive(null);
    },
    cancel: () => setLive(null),
    patchSelected,
    deleteSelected,
    clearAll,
    undo,
    escape,
  };

  // Keyboard shortcuts. The handler reads the latest api through a ref, so the listeners are attached once.
  const latest = useRef(api);
  useEffect(() => {
    latest.current = api;
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Shift") shiftRef.current = true;
      if (typing(e.target)) return;
      const a = latest.current;
      if (e.key === "Escape") a.escape();
      else if ((e.key === "Delete" || e.key === "Backspace") && a.selectedId) {
        e.preventDefault();
        a.deleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && a.canUndo) {
        e.preventDefault();
        a.undo();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Shift") shiftRef.current = false;
    };
    const blur = () => {
      shiftRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return api;
}
