import "server-only";
import * as data from "@/lib/data";
import { type Check, healthChecks } from "@/lib/health";
import { spentThisMonth } from "@/lib/llm/client";
import { llmConfig } from "@/lib/llm/env";
import { signalState } from "@/lib/signals";
import * as wealth from "@/lib/wealth/data";

/** Reads everything /estado and the panel banner need, then runs the pure checks. */
export async function loadHealth(now = new Date()): Promise<Check[]> {
  const [runs, lastMarket, open, sigs, instruments, txs, prices, analyses, usage] = await Promise.all([
    data.latestRuns(30),
    data.lastMarketDate(),
    data.positions("open"),
    data.signals({}),
    wealth.instruments(),
    wealth.transactions(),
    wealth.recentPrices(30),
    wealth.analyses(1),
    data.llmUsage(),
  ]);
  const recent = sigs.filter((s) => s.blocked_by === null && Date.parse(`${s.as_of}T00:00:00Z`) > now.getTime() - 60 * 86_400_000);
  const evs = await data.events(recent.map((s) => s.id));
  const pending = recent.filter((s) => {
    const st = signalState(s.stop0, evs.filter((e) => e.signal_id === s.id)).status;
    return st === "pendiente" || st === "abierta";
  });
  const held = new Set(txs.map((t) => t.instrument_id).filter((x): x is string => !!x));
  const lastBy = new Map<string, string>();
  for (const p of prices) if (!lastBy.has(p.instrument_id) || p.date > (lastBy.get(p.instrument_id) ?? "")) lastBy.set(p.instrument_id, p.date);
  const cfg = llmConfig(process.env);
  return healthChecks({
    now,
    runs,
    lastMarketDate: lastMarket,
    liveSignals: open.length + pending.length,
    wealthPrices: instruments
      .filter((i) => held.has(i.id) && i.kind !== "efectivo" && i.price_symbol)
      .map((i) => ({ name: i.ticker ?? i.name, kind: i.kind, lastDate: lastBy.get(i.id) ?? null })),
    lastAnalysisAt: analyses[0]?.created_at ?? null,
    llm: "error" in cfg ? { spentUsd: 0, budgetUsd: 0, configured: false } : { spentUsd: spentThisMonth(usage.costs, now), budgetUsd: cfg.budget, configured: true },
  });
}
