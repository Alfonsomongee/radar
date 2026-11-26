"use client";

import { ColorType, createChart, LineSeries, LineStyle, type Time } from "lightweight-charts";
import { useEffect, useRef } from "react";
import { num } from "@/lib/format";
import { normalizeLinePoints } from "@/lib/line-chart";
import { type ChartColor, chartColor, chartPalette, isDark } from "@/lib/theme";

export type Line = { title: string; color: ChartColor; points: { date: string; value: number }[] };

/** Lines on one price scale, with optional horizontal reference levels. */
export function LineChart({ lines, levels = [], height = 260 }: { lines: Line[]; levels?: number[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dark = isDark();
    const c = chartPalette(dark);
    const grid = c.grid;
    const chart = createChart(el, {
      autoSize: true,
      localization: { locale: "es-ES", priceFormatter: (p: number) => num(p, Math.abs(p) >= 1000 ? 0 : 2) },
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: c.text, attributionLogo: true },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
    });
    lines.forEach((l, i) => {
      const s = chart.addSeries(LineSeries, { color: chartColor(l.color, dark), lineWidth: i === 0 ? 2 : 1, priceLineVisible: false, title: l.title });
      s.setData(normalizeLinePoints(l.points).map((p) => ({ time: p.date as Time, value: p.value })));
      if (i === 0) for (const v of levels) s.createPriceLine({ price: v, color: c.faint, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
    });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [lines, levels]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}
