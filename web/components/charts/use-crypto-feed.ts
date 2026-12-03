"use client";

import { useEffect, useRef, useState } from "react";
import { applyLiveBar, BINANCE_REST, binanceKlinesUrl, binanceWsUrl, coinbaseCandlesUrl, coinbaseGranularity, coinbaseProduct, coinbaseWindows, mergePages, parseBinanceKlineEvent } from "@/lib/charts/crypto";
import { parseBinanceKlines, parseCoinbaseCandles } from "@/lib/charts/parsers";
import type { CryptoSymbol } from "@/lib/charts/symbols";
import type { Tf } from "@/lib/charts/timeframes";
import type { Bar } from "@/lib/charts/types";

// Crypto runs in the BROWSER: Binance answers 451 to US cloud IPs and both APIs are public with open CORS (ADR-0018).

type CryptoTf = "4h" | "1d" | "1w" | "1M" | "3M";
const PAGES: Record<CryptoTf, number> = { "4h": 3, "1d": 2, "1w": 1, "1M": 1, "3M": 1 };
export type CryptoStatus = "loading" | "live" | "frozen" | "reconnecting" | "error";

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Binance klines (with `takerBuyBaseAssetVolume`), several pages back in time, trying the mirror when the main host fails. */
export async function fetchBinanceHistory(symbol: CryptoSymbol, tf: CryptoTf): Promise<Bar[]> {
  let lastError = "sin respuesta";
  for (const base of BINANCE_REST) {
    try {
      const pages: Bar[][] = [];
      let end: number | undefined;
      for (let i = 0; i < PAGES[tf]; i++) {
        const page = parseBinanceKlines(await getJson(binanceKlinesUrl({ base, symbol, tf, endTimeMs: end })));
        if (!page.length) break;
        pages.push(page);
        end = (page[0] as Bar).t * 1000 - 1;
        if (page.length < 1000) break;
      }
      if (pages.length) return mergePages(pages);
    } catch (e) {
      lastError = e instanceof Error ? e.message : lastError;
    }
  }
  throw new Error(`Binance: ${lastError}`);
}

type Feed = { key: string; status: CryptoStatus; error: string | null; bars: Bar[]; fetchedAt: string | null };
const EMPTY: Omit<Feed, "key"> = { status: "loading", error: null, bars: [], fetchedAt: null };

/** Candles + live WebSocket of a crypto pair, and (when asked) the Coinbase candles for the premium index. State is keyed by symbol and timeframe, so a
 * change shows "loading" immediately without resetting state inside an effect. */
export function useCryptoFeed(p: { enabled: boolean; symbol: CryptoSymbol; tf: Tf; wantPremium: boolean; freeze?: boolean }) {
  const { enabled, symbol, tf, wantPremium, freeze = false } = p;
  const key = `${symbol}|${tf}`;
  const [feed, setFeed] = useState<Feed>({ key: "", ...EMPTY });
  const [cb, setCb] = useState<{ key: string; bars: Bar[] | null; error: string | null }>({ key: "", bars: null, error: null });
  const firstT = useRef<number | null>(null);
  const cur = feed.key === key ? feed : { key, ...EMPTY };
  const ready = cur.bars.length > 0;

  // History first, then the WebSocket (skipped when `freeze` is set for deterministic capture snapshots)
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: number | undefined;
    let flush: number | undefined;
    let pending: Bar | null = null;
    const patch = (f: (prev: Feed) => Feed) => !cancelled && setFeed((prev) => f(prev.key === key ? prev : { key, ...EMPTY }));

    const connect = () => {
      if (cancelled) return;
      ws = new WebSocket(binanceWsUrl(symbol, tf as CryptoTf));
      ws.onopen = () => {
        retry = 0;
        patch((f) => ({ ...f, status: "live" }));
      };
      ws.onmessage = (m) => {
        try {
          const ev = parseBinanceKlineEvent(JSON.parse(String(m.data)));
          if (ev) pending = ev.bar;
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        if (cancelled) return;
        patch((f) => ({ ...f, status: "reconnecting" }));
        timer = window.setTimeout(connect, Math.min(30_000, 2000 * 2 ** retry++));
      };
      ws.onerror = () => ws?.close();
    };

    fetchBinanceHistory(symbol, tf as CryptoTf)
      .then((bars) => {
        if (cancelled) return;
        firstT.current = (bars[0] as Bar).t;
        patch((f) => ({ ...f, bars, error: null, fetchedAt: new Date().toISOString(), ...(freeze ? { status: "frozen" as const } : {}) }));
        if (freeze) return;
        connect();
        // Throttle the redraws: the socket can send several frames per second.
        flush = window.setInterval(() => {
          if (!pending) return;
          const live = pending;
          pending = null;
          patch((f) => ({ ...f, bars: applyLiveBar(f.bars, live), fetchedAt: new Date().toISOString() }));
        }, 1000);
      })
      .catch((e: unknown) => patch((f) => ({ ...f, status: "error", error: e instanceof Error ? e.message : "Binance no respondió" })));

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(flush);
      ws?.close();
    };
  }, [enabled, symbol, tf, key, freeze]);

  // Coinbase candles (premium index): history in windows of 300 candles, then the newest window every minute while the tab is visible
  const cbKey = `${key}|${wantPremium}`;
  useEffect(() => {
    if (!enabled || !wantPremium || !ready || firstT.current === null) return;
    let cancelled = false;
    const gran = coinbaseGranularity(tf);
    const product = coinbaseProduct(symbol);
    const fromSec = Math.max(firstT.current, Math.floor(Date.now() / 1000) - gran * 300 * 8); // at most 8 requests
    const load = async (windows: { startSec: number; endSec: number }[]) => {
      const pages: Bar[][] = [];
      for (const w of windows) {
        pages.push(parseCoinbaseCandles(await getJson(coinbaseCandlesUrl({ product, granularity: gran, ...w }))));
        await new Promise((r) => setTimeout(r, 150)); // gentle with the public rate limit
      }
      return pages;
    };
    load(coinbaseWindows(fromSec, Math.floor(Date.now() / 1000), gran))
      .then((pages) => !cancelled && setCb({ key: cbKey, bars: mergePages(pages), error: null }))
      .catch((e: unknown) => !cancelled && setCb({ key: cbKey, bars: null, error: e instanceof Error ? `Coinbase: ${e.message}` : "Coinbase no respondió" }));
    if (freeze) {
      return () => {
        cancelled = true;
      };
    }
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Math.floor(Date.now() / 1000);
      load(coinbaseWindows(now - gran * 6, now, gran))
        .then((pages) => !cancelled && setCb((prev) => (prev.key === cbKey ? { ...prev, bars: mergePages([...(prev.bars ? [prev.bars] : []), ...pages]) } : prev)))
        .catch(() => undefined);
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled, wantPremium, ready, symbol, tf, cbKey, freeze]);

  const cbCur = cb.key === cbKey ? cb : { key: cbKey, bars: null, error: null };
  return { base: cur.bars, status: cur.status, error: cur.error, coinbase: cbCur.bars, premiumError: cbCur.error, fetchedAt: cur.fetchedAt, coinbaseDone: !wantPremium || cb.key === cbKey };
}
