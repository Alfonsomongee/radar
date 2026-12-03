"use client";

import { useEffect, useState } from "react";
import { cryptoView } from "@/lib/charts/crypto";
import { viewBars, isIntraday, type Tf } from "@/lib/charts/timeframes";
import { isCryptoSymbol, type Benchmark } from "@/lib/charts/symbols";
import type { Bar } from "@/lib/charts/types";
import { fetchBinanceHistory } from "./use-crypto-feed";

/** Benchmark candles for the Mansfield pane, loaded only while that pane is on. Stock benchmarks come from the authenticated route (daily
 * history aggregated like the chart); BTCUSDT comes from Binance. A pair that cannot be built (crypto benchmark on 5m/15m/1h) gives `null`. */
export function useBenchmark(p: { enabled: boolean; bench: Benchmark; tf: Tf }): { bars: Bar[] | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<{ key: string; bars: Bar[] | null; error: string | null }>({ key: "", bars: null, error: null });
  const key = `${p.bench}|${p.tf}`;
  useEffect(() => {
    if (!p.enabled) return;
    let cancelled = false;
    const done = (bars: Bar[] | null, error: string | null) => !cancelled && setState({ key, bars, error });
    (async () => {
      if (isCryptoSymbol(p.bench)) {
        if (p.tf === "5m" || p.tf === "15m" || p.tf === "1h") return done(null, "BTCUSDT solo se compara desde 4H");
        return done(cryptoView(await fetchBinanceHistory(p.bench, p.tf as "4h" | "1d" | "1w" | "1M" | "3M"), p.tf), null);
      }
      const q = new URLSearchParams({ symbol: p.bench, tf: isIntraday(p.tf) ? p.tf : "1d" });
      if (!isIntraday(p.tf)) q.set("since", "2016-01-01");
      const r = await fetch(`/api/chart-data?${q}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; bars?: Bar[] } | null;
      if (!r.ok || !j?.ok || !j.bars) return done(null, j?.error ?? `HTTP ${r.status}`);
      done(viewBars(j.bars, p.tf, "stock"), null);
    })().catch((e: unknown) => done(null, e instanceof Error ? e.message : "No se pudo cargar el benchmark"));
    return () => {
      cancelled = true;
    };
  }, [p.enabled, p.bench, p.tf, key]);
  return state.key === key ? { bars: state.bars, error: state.error, loading: false } : { bars: null, error: null, loading: p.enabled };
}
