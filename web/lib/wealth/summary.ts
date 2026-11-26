import "server-only";
import * as radar from "@/lib/data";
import * as wealth from "@/lib/wealth/data";
import { lookThrough } from "@/lib/wealth/contribution";
import { deriveLots } from "@/lib/wealth/lots";
import { latestByMetric } from "@/lib/wealth/metrics/facts";
import { D, ZERO } from "@/lib/wealth/money";
import type { CurvePoint } from "@/lib/wealth/period";
import { checkTargets, currentTargets, deviations } from "@/lib/wealth/targets";
import { latestPrices, valuate } from "@/lib/wealth/valuation";

/** Everything the wealth views share (Inicio and /patrimonio): valuation, curve, targets, issues. */
export async function wealthSummary() {
  const [accounts, instruments, txs, links, prices, fetched, snaps, targetRows] = await Promise.all([
    wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.transferLinks(), wealth.recentPrices(), wealth.lastPriceFetch(), wealth.totalSnapshots(), wealth.targets(),
  ]);
  const latest = latestPrices(prices);
  const ecb = instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const fxRow = ecb ? latest.get(ecb.id) : undefined;
  const radarFx = await radar.latestEurusd().catch(() => null);
  const eurusd = fxRow ? fxRow.price : radarFx ? D(radarFx.eurusd) : null;
  const lots = deriveLots(txs, instruments, links);
  const v = valuate(txs, instruments, accounts, lots.open, latest, eurusd);
  const total = v.totalEur;
  const latent = v.positions.reduce((s, p) => s.plus(p.latentEur ?? ZERO), ZERO);
  const today = new Date().toISOString().slice(0, 10);
  const age = (d: string | null) => (d ? Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000) : null);
  const stale = v.positions.filter((p) => p.priceDate && (age(p.priceDate) ?? 0) > 5);
  const curve: CurvePoint[] = snaps.map((c) => ({ date: c.date, value: Number(c.value_eur), invested: Number(c.invested_eur) }));
  const lastCurve = curve[curve.length - 1];
  const curveStale = lastCurve ? (age(lastCurve.date) ?? 0) > 7 : false;

  // Real exposure to NVIDIA: direct shares + the NVIDIA weight typed from each fund's factsheet (pf_metrics).
  const funds = v.positions.filter((p) => p.instrument.kind === "fondo" && p.valueEur);
  const fundWeights = latestByMetric((await wealth.metrics(funds.map((p) => p.instrument.id))).filter((m) => m.metric === "nvda_weight_pct"));
  const nvdaDirect = v.positions.filter((p) => p.instrument.ticker === "NVDA").reduce((s, p) => s + (p.valueEur ? p.valueEur.toNumber() : 0), 0);
  const nvda = lookThrough(
    nvdaDirect,
    funds.map((p) => ({ valueEur: (p.valueEur as ReturnType<typeof D>).toNumber(), weightPct: fundWeights.find((m) => m.scope === p.instrument.id)?.value ?? null })),
    total.toNumber(),
  );

  // Deviation versus the target allocation (percentage points). Core = index funds; buckets = whole wealth.
  const targets = currentTargets(targetRows, today);
  const checks = checkTargets(targets);
  const coreValues = new Map(v.positions.filter((p) => p.instrument.kind === "fondo" && p.instrument.analyzer_profile === "nucleo" && p.valueEur).map((p) => [p.instrument.id, p.valueEur as ReturnType<typeof D>]));
  const coreDev = deviations(coreValues, targets.filter((t) => t.scope === "nucleo"));
  const bucketDev = deviations(v.byBucket, targets.filter((t) => t.scope === "bucket"));
  // Asset classes (fondo, accion, cripto, efectivo...) over the whole wealth: scope 'type'.
  const classTargets = new Map(targets.filter((t) => t.scope === "type").map((t) => [t.scope_id, Number(t.target_pct)]));
  const classDev = classTargets.size ? deviations(v.byKind, targets.filter((t) => t.scope === "type")) : [];

  return { accounts, instruments, txs, fetched, v, total, latent, stale, issues: lots.issues, curve, curveStale, nvda, targets, checks, coreDev, bucketDev, classDev, classTargets, age, today };
}

export type WealthSummary = Awaited<ReturnType<typeof wealthSummary>>;
