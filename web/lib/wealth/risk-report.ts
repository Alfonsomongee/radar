import "server-only";
import { factorDays } from "@/lib/data";
import { blend, exposure, weeklyFactors, type Exposure } from "@/lib/factors";
import * as wealthData from "@/lib/wealth/data";
import { shortName } from "@/lib/wealth/names";
import {
  SCENARIOS,
  covariance,
  fillWithBeta,
  fridays,
  maxDrawdown,
  monteCarlo,
  path,
  priceAt,
  reweight,
  recentMonthly,
  riskContributions,
  scenarioMoves,
  usdToEur,
  weeklyReturns,
  type Pt,
} from "@/lib/wealth/risk";
import type { WealthSummary } from "@/lib/wealth/summary";

export type RiskReport = Awaited<ReturnType<typeof riskReport>>;

/** Risk of today's mix, from the stored prices (pf_prices) and the current valuation. */
export async function riskReport(w: WealthSummary, opts: { mu: number; monthly?: number; years?: number; classTargets?: Map<string, number> }) {
  const total = w.total.toNumber();
  const held = w.v.positions.filter((p) => p.valueEur && p.valueEur.toNumber() > 0);
  if (total <= 0 || held.length === 0) return null;
  const prices = await wealthData.allPrices();
  const by = new Map<string, Pt[]>();
  for (const p of prices) {
    const arr = by.get(p.instrument_id) ?? [];
    arr.push({ date: p.date, price: Number(p.price) });
    by.set(p.instrument_id, arr);
  }
  const fx = w.instruments.find((i) => i.price_symbol === "ECB:EURUSD");
  const eurusd = fx ? (by.get(fx.id) ?? []) : [];
  const eurSeries = (id: string, ccy: string): Pt[] => {
    const s = by.get(id) ?? [];
    return ccy === "USD" ? usdToEur(s, eurusd) : s;
  };
  const spy = w.instruments.find((i) => i.ticker === "SPY" && i.kind === "efectivo");
  const market = spy ? eurSeries(spy.id, spy.currency) : [];
  if (market.length < 60) return null;

  const weeks = fridays(market[0]?.date as string, w.today);
  const mkt = weeklyReturns(market, weeks);
  const assets = held.map((p) => {
    const cash = p.instrument.kind === "efectivo";
    const series = cash ? [] : eurSeries(p.instrument.id, p.instrument.currency);
    return { p, cash, series, value: p.valueEur?.toNumber() ?? 0, name: shortName(p.instrument) };
  });
  const weights = assets.map((a) => a.value / total);
  const fill = fillWithBeta(
    assets.map((a, i) => ({ id: a.p.instrument.id, weight: weights[i] as number, returns: a.cash ? [] : weeklyReturns(a.series, weeks), cash: a.cash })),
    mkt,
  );
  // Only weeks with a market return (the proxy needs it).
  const keep = mkt.map((x, i) => (x !== null ? i : -1)).filter((i) => i >= 0);
  const m = fill.filled.map((row) => keep.map((i) => row[i] as number));
  const port = keep.map((_, k) => m.reduce((s, row, j) => s + (weights[j] as number) * (row[k] as number), 0));
  const cov = covariance(m);
  const rc = riskContributions(weights, cov);
  const volAnnual = rc.vol * Math.sqrt(52);
  const growth = path(port);
  const dd = maxDrawdown(growth);
  const weekDates = keep.map((i) => weeks[i + 1] as string);
  const worstWeek = port.reduce((best, x, k) => (x < best.r ? { r: x, date: weekDates[k] as string } : best), { r: 0, date: "" });

  const rows = assets.map((a, i) => ({
    id: a.p.instrument.id,
    name: a.name,
    kind: a.p.instrument.kind,
    value: a.value,
    weight: weights[i] as number,
    riskShare: rc.share[i] as number,
    vol: Math.sqrt(Math.max(cov[i]?.[i] ?? 0, 0) * 52),
    beta: a.cash ? 0 : (fill.betas[a.p.instrument.id] ?? null),
    proxiedWeeks: fill.proxied[a.p.instrument.id] ?? 0,
    since: a.series[0]?.date ?? null,
  }));

  const stressAssets = assets.map((a, i) => ({ id: a.p.instrument.id, series: a.series, beta: rows[i]?.beta ?? null, cash: a.cash }));
  const historical = SCENARIOS.map((sc) => {
    const mv = scenarioMoves(sc, stressAssets, market);
    const eur = mv.reduce((s, x, i) => s + x.move * (assets[i]?.value ?? 0), 0);
    return { ...sc, eur, pct: eur / total, approx: mv.flatMap((x, i) => (x.approx ? [assets[i]?.name ?? x.id] : [])) };
  });
  const shock = (label: string, f: (a: (typeof assets)[number], beta: number | null) => number) => {
    const eur = assets.reduce((s, a, i) => s + f(a, rows[i]?.beta ?? null) * a.value, 0);
    return { label, eur, pct: eur / total };
  };
  const isCrypto = (a: (typeof assets)[number]) => a.p.instrument.kind === "cripto";
  const hypothetical = [
    shock("La bolsa de EE. UU. cae un 20 %", (a, b) => (a.cash ? 0 : (b ?? 1) * -0.2)),
    shock("La bolsa cae un 35 % (como en 2008 o en marzo de 2020)", (a, b) => (a.cash ? 0 : (b ?? 1) * -0.35)),
    shock("Las criptomonedas caen un 60 % y el resto no se mueve", (a) => (isCrypto(a) ? -0.6 : 0)),
  ];

  // Style: weekly regression on the developed-markets Fama-French factors (USD returns).
  const fDays = await factorDays("developed", weeks[0] as string).catch(() => []);
  const wf = weeklyFactors(fDays, weeks);
  const usd = (a: (typeof assets)[number]): Pt[] =>
    a.p.instrument.currency === "USD" ? (by.get(a.p.instrument.id) ?? []) : a.series.flatMap((x) => {
      const r = priceAt(eurusd, x.date);
      return r ? [{ date: x.date, price: x.price * r }] : [];
    });
  const styles = assets.flatMap((a, i) => {
    if (a.cash) return [];
    const e = exposure(weeklyReturns(usd(a), weeks), wf);
    return e ? [{ id: a.p.instrument.id, name: a.name, kind: a.p.instrument.kind, weight: weights[i] as number, e }] : [];
  });
  const equity = styles.filter((x) => x.kind !== "cripto");
  const equityLoadings = blend(equity.map((x) => ({ weight: x.weight, e: x.e })));
  const equityShare = assets.filter((a) => !a.cash && a.p.instrument.kind !== "cripto").reduce((s, a) => s + a.value, 0) / total;
  const factorsTo = fDays[fDays.length - 1]?.date ?? null;

  // Risk by asset class today and, if there is a class target, at the target mix.
  const classes = assets.map((a) => a.p.instrument.kind as string);
  const byClass = (wts: number[], share: number[]) => {
    const m = new Map<string, { weight: number; risk: number }>();
    classes.forEach((c, i) => {
      const cur = m.get(c) ?? { weight: 0, risk: 0 };
      m.set(c, { weight: cur.weight + (wts[i] as number), risk: cur.risk + (share[i] as number) });
    });
    return [...m.entries()].map(([cls, x]) => ({ cls, ...x })).sort((a, b) => b.risk - a.risk);
  };
  const classNow = byClass(weights, rc.share);
  let target: { vol: number; missing: string[]; byClass: ReturnType<typeof byClass> } | null = null;
  if (opts.classTargets && [...opts.classTargets.values()].some((t) => t > 0)) {
    const rw = reweight(assets.map((a) => a.value), classes, opts.classTargets);
    const trc = riskContributions(rw.weights, cov);
    target = { vol: trc.vol * Math.sqrt(52), missing: rw.missing, byClass: byClass(rw.weights, trc.share) };
  }

  const monthly = opts.monthly ?? recentMonthly(w.curve);
  const mc = monteCarlo({ value: total, monthly, mu: opts.mu, sigma: volAnnual, years: opts.years ?? 10 });
  return {
    total,
    rows: rows.sort((a, b) => b.riskShare - a.riskShare),
    volAnnual,
    dd: { pct: dd.dd, from: weekDates[dd.peakAt - 1] ?? weeks[0], to: weekDates[dd.troughAt - 1] ?? null },
    worstWeek,
    weeks: port.length,
    from: weekDates[0] ?? null,
    proxied: rows.filter((r) => r.proxiedWeeks > 0 && r.kind !== "efectivo"),
    historical,
    hypothetical,
    mc,
    classNow,
    target,
    style: { rows: styles as { id: string; name: string; kind: string; weight: number; e: Exposure }[], equityLoadings, equityShare, equityNames: equity.map((x) => x.name), to: factorsTo },
    monthly,
    mu: opts.mu,
  };
}
