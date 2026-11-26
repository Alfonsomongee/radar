"use client";

import { useEffect, useMemo, useState } from "react";
import { BINANCE_REST } from "@/lib/charts/crypto";
import { binanceTickerUrl, type Quote, quotesFromBinance } from "@/lib/charts/quotes";
import { isMarketOpen } from "@/lib/charts/session";
import { groupOf } from "@/lib/charts/watchlist";

const STOCK_EVERY_MS = 60_000;
const CRYPTO_EVERY_MS = 30_000;
const CLOSED_EVERY_MS = 10 * 60_000;

type State = { quotes: Record<string, Quote>; stockError: string | null; cryptoError: string | null; stockAt: number | null; cryptoAt: number | null };
const EMPTY: State = { quotes: {}, stockError: null, cryptoError: null, stockAt: null, cryptoAt: null };

/** Quotes of the watchlist: stocks and ETFs from our route (one Alpaca request, ~15 min delayed), crypto straight from the browser to Binance (24 h ticker).
 * Refreshes only with the tab visible: crypto every 30 s, stocks every 60 s while the US market is open (04:00-20:00 ET) and every 10 minutes otherwise. */
export function useQuotes(symbols: readonly string[]): { quotes: Record<string, Quote>; error: string | null; loading: boolean } {
  const key = symbols.join(",");
  const [state, setState] = useState<State>(EMPTY);

  useEffect(() => {
    const stocks = key.split(",").filter((s) => s && groupOf(s) === "stocks");
    const crypto = key.split(",").filter((s) => s && groupOf(s) === "crypto");
    let cancelled = false;
    let lastStocks = 0;
    let lastCrypto = 0;
    let busyStocks = false;
    let busyCrypto = false;

    const loadStocks = async () => {
      if (!stocks.length || busyStocks) return;
      busyStocks = true;
      lastStocks = Date.now();
      try {
        const r = await fetch(`/api/chart-quotes?symbols=${encodeURIComponent(stocks.join(","))}`, { cache: "no-store" });
        const j = (await r.json().catch(() => null)) as { ok?: boolean; quotes?: Quote[]; error?: string } | null;
        if (cancelled) return;
        if (!r.ok || !j?.ok) {
          setState((s) => ({ ...s, stockError: j?.error ?? `Cotizaciones de acciones: HTTP ${r.status}` }));
          return;
        }
        setState((s) => ({ ...s, quotes: { ...s.quotes, ...Object.fromEntries((j.quotes ?? []).map((q) => [q.symbol, q])) }, stockError: null, stockAt: Date.now() }));
      } catch {
        if (!cancelled) setState((s) => ({ ...s, stockError: "Sin conexión con las cotizaciones de acciones" }));
      } finally {
        busyStocks = false;
      }
    };

    const loadCrypto = async () => {
      if (!crypto.length || busyCrypto) return;
      busyCrypto = true;
      lastCrypto = Date.now();
      try {
        for (const base of BINANCE_REST) {
          try {
            const r = await fetch(binanceTickerUrl(base, crypto), { cache: "no-store" });
            if (!r.ok) continue;
            const quotes = quotesFromBinance(await r.json());
            if (cancelled) return;
            setState((s) => ({ ...s, quotes: { ...s.quotes, ...Object.fromEntries(quotes.map((q) => [q.symbol, q])) }, cryptoError: null, cryptoAt: Date.now() }));
            return;
          } catch {
            // try the mirror
          }
        }
        if (!cancelled) setState((s) => ({ ...s, cryptoError: "Sin conexión con Binance" }));
      } finally {
        busyCrypto = false;
      }
    };

    void loadStocks();
    void loadCrypto();
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastCrypto >= CRYPTO_EVERY_MS) void loadCrypto();
      if (now - lastStocks >= (isMarketOpen(now, true) ? STOCK_EVERY_MS : CLOSED_EVERY_MS)) void loadStocks();
    }, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(tick);
    };
  }, [key]);

  const wanted = useMemo(() => new Set(key.split(",").filter(Boolean)), [key]);
  const quotes = useMemo(() => Object.fromEntries(Object.entries(state.quotes).filter(([s]) => wanted.has(s))), [state.quotes, wanted]);
  const error = [state.stockError, state.cryptoError].filter(Boolean).join(" · ") || null;
  const loading = wanted.size > 0 && Object.keys(quotes).length === 0 && !error;
  return { quotes, error, loading };
}
