import type { ChartColor } from "@/lib/theme";

/** A horizontal reference line drawn on the price pane of the chart (the Radar's trigger, limit and stop of a live signal). Display only. */
export type ChartLevel = { price: number; title: string; color: ChartColor };
