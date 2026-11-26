"use client";

import { useEffect, useRef } from "react";

/** TradingView advanced chart (auxiliary tab, SPEC §6). Loaded only when the tab opens. */
export function TradingViewWidget({ symbol }: { symbol: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = '<div class="tradingview-widget-container__widget" style="height:100%;width:100%"></div>';
    const s = document.createElement("script");
    s.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    s.async = true;
    s.type = "text/javascript";
    s.innerHTML = JSON.stringify({
      autosize: true,
      symbol: symbol.replace(".", "-"),
      interval: "D",
      timezone: "Europe/Madrid",
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      style: "1",
      locale: "es",
      allow_symbol_change: false,
      support_host: "https://www.tradingview.com",
    });
    el.appendChild(s);
    return () => {
      el.innerHTML = "";
    };
  }, [symbol]);
  // TradingView's script writes `width:100%; height:100%` inline on its container, which overrides any size set
  // on that element and left the iframe at 150 px. So the SIZE lives on an outer wrapper (definite height) and
  // the widget container just fills it. The wrapper breaks out of the max-w-6xl column to ~96 % of the viewport
  // width and takes the viewport height below the header (never under 560 px); 96vw < 100vw: no horizontal scroll.
  return (
    <div className="relative left-1/2 h-[max(560px,calc(100dvh-11rem))] w-[96vw] -translate-x-1/2">
      <div ref={ref} className="tradingview-widget-container h-full w-full" />
    </div>
  );
}
