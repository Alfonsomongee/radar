"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { autoRefreshDue, cooldownLeftMs, type RefreshMode, refreshIdleReason } from "@/lib/charts/refresh";
import { isIntraday, replaceTail, type Tf } from "@/lib/charts/timeframes";
import type { Bar } from "@/lib/charts/types";

export type FeedMeta = { label: string; delayMinutes: number; note: string | null; fetchedAt: string };

const dayOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Keeps the candles of a stock fresh: every 5 minutes (only with the tab visible and the US market open, or 04:00-20:00 ET with Pre/Post) or on
 * demand with a 15 s cooldown. Candles live only in this component's memory (nothing is written anywhere, ADR-0018). */
export function useStockFeed(p: { enabled: boolean; symbol: string; tf: Tf; ext: boolean; mode: RefreshMode; initial: { base: Bar[]; meta: FeedMeta } | null }) {
  const { enabled, symbol, tf, ext, mode } = p;
  const [base, setBase] = useState<Bar[]>(p.initial?.base ?? []);
  const [meta, setMeta] = useState<FeedMeta | null>(p.initial?.meta ?? null);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const lastTry = useRef(p.initial ? Date.parse(p.initial.meta.fetchedAt) : 0);
  const [lastManualMs, setLastManualMs] = useState<number | null>(null);
  const [clock, setClock] = useState(0); // wall clock, advanced only from timers and handlers (never read during render)
  const [visible, setVisible] = useState(true);
  const busy = useRef(false);
  const baseRef = useRef(base);
  useEffect(() => {
    baseRef.current = base;
  }, [base]);

  const refresh = useCallback(async () => {
    if (!enabled || busy.current) return;
    busy.current = true;
    lastTry.current = Date.now(); // a failure waits for the next 5 minutes instead of hammering the route
    setStatus("loading");
    try {
      const q = new URLSearchParams({ symbol, tf: isIntraday(tf) ? tf : "1d", ext: ext ? "1" : "0" });
      if (!isIntraday(tf)) {
        const last = baseRef.current[baseRef.current.length - 1];
        q.set("since", last ? dayOf(last.t - 7 * 86_400) : "2016-01-01"); // a week of overlap
      }
      const r = await fetch(`/api/chart-data?${q}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; bars?: Bar[]; fetchedAt?: string } | null;
      if (!r.ok || !j?.ok || !j.bars) throw new Error(r.status === 401 || r.status === 403 ? "Sesión caducada: vuelve a entrar" : (j?.error ?? `HTTP ${r.status}`));
      const bars = j.bars;
      setBase((prev) => (isIntraday(tf) ? bars : replaceTail(prev, bars)));
      setMeta((m) => (m ? { ...m, fetchedAt: j.fetchedAt ?? new Date().toISOString() } : m));
      setError(null);
      setStatus("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar");
      setStatus("error");
    } finally {
      busy.current = false;
    }
  }, [enabled, symbol, tf, ext]);

  // Clock + tab visibility: a slow tick (15 s) for the auto-refresh decision, a fast one (1 s) only while the manual cooldown counts down.
  const cooling = cooldownLeftMs(lastManualMs, clock) > 0;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      const now = Date.now();
      const vis = document.visibilityState === "visible";
      setClock(now);
      setVisible(vis);
      if (autoRefreshDue({ lastMs: lastTry.current, nowMs: now, mode, visible: vis, ext, crypto: false })) void refresh();
    };
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, cooling ? 1000 : 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, cooling, mode, ext, refresh]);

  const manual = useCallback(() => {
    const now = Date.now();
    if (cooldownLeftMs(lastManualMs, now) > 0) return;
    setLastManualMs(now);
    setClock(now);
    void refresh();
  }, [lastManualMs, refresh]);

  return {
    base,
    meta,
    status,
    error,
    manual,
    cooldownLeftSec: Math.ceil(cooldownLeftMs(lastManualMs, clock) / 1000),
    idleReason: enabled && clock > 0 ? refreshIdleReason({ mode, visible, nowMs: clock, ext, crypto: false }) : null,
  };
}
