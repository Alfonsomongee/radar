// Context measures from the literature (LITERATURA_SELECCION.md, ADR-0009), pure. Informative
// only: they do not enter any rule of the strategy.
import { type FactorDay, ols } from "./factors";

type Bar = { date: string; high: number; close: number };

/** Close over the highest high of the last 252 sessions (George and Hwang, 2004). 1 = at the high. */
export function nearHigh52(bars: Bar[]): { ratio: number; high: number; date: string } | null {
  const w = bars.slice(-252);
  const last = w[w.length - 1];
  if (!last || w.length < 200) return null;
  const top = w.reduce((m, b) => (b.high > m.high ? b : m), w[0] as Bar);
  return { ratio: last.close / top.high, high: top.high, date: top.date };
}

/** Largest daily return of the last 21 sessions (Bali, Cakici and Whitelaw, 2011). */
export function maxDailyReturn(bars: Bar[], n = 21): { ret: number; date: string } | null {
  if (bars.length < n + 1) return null;
  let best: { ret: number; date: string } | null = null;
  for (let i = bars.length - n; i < bars.length; i++) {
    const r = (bars[i] as Bar).close / (bars[i - 1] as Bar).close - 1;
    if (!best || r > best.ret) best = { ret: r, date: (bars[i] as Bar).date };
  }
  return best;
}

/** Month-end closes → monthly simple returns, keyed by YYYY-MM (first month dropped). */
export function monthlyReturns(bars: { date: string; close: number }[]): Map<string, number> {
  const last = new Map<string, number>();
  for (const b of bars) last.set(b.date.slice(0, 7), b.close);
  const ms = [...last.keys()].sort();
  const out = new Map<string, number>();
  for (let i = 1; i < ms.length; i++) out.set(ms[i] as string, (last.get(ms[i] as string) as number) / (last.get(ms[i - 1] as string) as number) - 1);
  return out;
}

/** Fama-French factors compounded per calendar month. */
export function monthlyFactors(days: FactorDay[]): Map<string, { rf: number; mkt_rf: number; smb: number; hml: number }> {
  const acc = new Map<string, { rf: number; mkt_rf: number; smb: number; hml: number }>();
  for (const d of days) {
    const k = d.date.slice(0, 7);
    const a = acc.get(k) ?? { rf: 1, mkt_rf: 1, smb: 1, hml: 1 };
    acc.set(k, { rf: a.rf * (1 + d.rf), mkt_rf: a.mkt_rf * (1 + d.mkt_rf), smb: a.smb * (1 + d.smb), hml: a.hml * (1 + d.hml) });
  }
  return new Map([...acc].map(([k, a]) => [k, { rf: a.rf - 1, mkt_rf: a.mkt_rf - 1, smb: a.smb - 1, hml: a.hml - 1 }]));
}

export type ResidualMomentum = { score: number; months: number; to: string; alphaFree12: number };

/** Residual momentum (Blitz, Huij and Martens, 2011): FF3 regression of monthly excess returns over
 * up to 36 months, then the residuals of months t−12 … t−2 summed and scaled by their standard
 * deviation. `t` is the last month with factor data. Null with fewer than 24 months. */
export function residualMomentum(rets: Map<string, number>, ff: Map<string, { rf: number; mkt_rf: number; smb: number; hml: number }>): ResidualMomentum | null {
  const months = [...rets.keys()].filter((m) => ff.has(m)).sort().slice(-36);
  if (months.length < 24) return null;
  const y = months.map((m) => (rets.get(m) as number) - (ff.get(m) as { rf: number }).rf);
  const f = months.map((m) => ff.get(m) as { mkt_rf: number; smb: number; hml: number });
  const fit = ols(y, [f.map((x) => x.mkt_rf), f.map((x) => x.smb), f.map((x) => x.hml)]);
  if (!fit) return null;
  const [a, b1, b2, b3] = fit.coef as [number, number, number, number];
  const resid = y.map((v, i) => v - (a + b1 * (f[i] as { mkt_rf: number }).mkt_rf + b2 * (f[i] as { smb: number }).smb + b3 * (f[i] as { hml: number }).hml));
  const window = resid.slice(-12, -1); // t−12 … t−2
  const mean = window.reduce((s, v) => s + v, 0) / window.length;
  const sd = Math.sqrt(window.reduce((s, v) => s + (v - mean) ** 2, 0) / (window.length - 1));
  const sum = window.reduce((s, v) => s + v, 0);
  return { score: sd > 0 ? sum / sd : 0, months: months.length, to: months[months.length - 1] as string, alphaFree12: sum };
}
