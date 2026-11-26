// Measurement of the verdicts (docs/ANALYZER.md §7). Pure and derived: it reads the immutable analyses and
// the stored price series and recomputes everything on demand, so nothing here can diverge from them.
//
//  - Forward return at 4 / 13 / 26 weeks of the asset in EUR against the benchmark (SPY converted to EUR),
//    with MFE / MAE, measured from the analysis date (for a sell episode: from its FIRST VENDER).
//  - Hit of VENDER / REDUCIR: the asset's return is LOWER than the benchmark's over the horizon.
//  - Base rate: share of 13-week windows, over the 3 years BEFORE the analysis on the same asset, in which
//    the asset returned less than the benchmark (so VENDER is not rewarded for assets that simply lag).
//  - The independent unit is the EPISODE, never the analysis row (episodes.ts).
//  - Contrast: one-sided binomial test of the hit count of mature VENDER episodes against the base rate;
//    with >= review_min_sell_episodes mature episodes and p > review_alpha the rules are "in review".
// PROVISIONAL: benchmark, hit definition, base rate and test (ANALYZER §7).
import { type AnalysisPoint, sellEpisodes } from "./episodes";
import { PARAMS } from "./params";

export type Pt = { date: string; price: number };
export const HORIZONS: readonly number[] = PARAMS.tracking.horizons_weeks;
/** Minimum 13-week windows to quote a base rate (PROVISIONAL: half a year of weekly starts). */
export const MIN_BASE_WINDOWS = 26;
const MAX_STALE_DAYS = 7;

const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10);
const ymd = (d: string, years: number) => {
  const x = new Date(ms(d));
  x.setUTCFullYear(x.getUTCFullYear() + years);
  return x.toISOString().slice(0, 10);
};

/** Converts a USD series to EUR with the ECB rate (USD per EUR) on or before each date; other currencies are not converted. */
export function toEur(series: { date: string; price: number; currency: string }[], eurusd: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of series) {
    if (p.currency === "EUR") out.push({ date: p.date, price: p.price });
    else if (p.currency === "USD") {
      const fx = onOrBefore(eurusd, p.date);
      if (fx && fx.price > 0) out.push({ date: p.date, price: p.price / fx.price });
    }
  }
  return out;
}

/** Last point on or before `date` that is at most MAX_STALE_DAYS old (series ascending). */
export function onOrBefore(s: Pt[], date: string, maxStale = MAX_STALE_DAYS): Pt | null {
  let lo = 0;
  let hi = s.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((s[mid] as Pt).date <= date) {
      hit = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const p = hit >= 0 ? (s[hit] as Pt) : null;
  return p && (ms(date) - ms(p.date)) / 86_400_000 <= maxStale ? p : null;
}

export type Forward = { ret: number; mfe: number; mae: number };

/** Return, best (MFE) and worst (MAE) excursion over `weeks` from `d0`, or null while the window is not complete. */
export function forward(s: Pt[], d0: string, weeks: number): Forward | null {
  const end = addDays(d0, weeks * 7);
  const last = s[s.length - 1];
  if (!last || last.date < end) return null; // not mature: the data does not reach the end of the window
  const p0 = onOrBefore(s, d0);
  const p1 = onOrBefore(s, end);
  if (!p0 || !p1) return null;
  const inside = s.filter((p) => p.date > p0.date && p.date <= end).map((p) => p.price);
  const hi = Math.max(p0.price, ...inside);
  const lo = Math.min(p0.price, ...inside);
  return { ret: p1.price / p0.price - 1, mfe: hi / p0.price - 1, mae: lo / p0.price - 1 };
}

/** Share of 13-week windows (weekly starts, 3 years back from d0, ending on or before d0) in which the asset lagged the benchmark. */
export function baseRate(asset: Pt[], bench: Pt[], d0: string, weeks = 13, years = 3): { rate: number; windows: number } | null {
  let windows = 0;
  let lag = 0;
  for (let start = ymd(d0, -years); addDays(start, weeks * 7) <= d0; start = addDays(start, 7)) {
    const a = forward(asset, start, weeks);
    const b = forward(bench, start, weeks);
    if (!a || !b) continue;
    windows++;
    if (a.ret < b.ret) lag++;
  }
  return windows >= MIN_BASE_WINDOWS ? { rate: lag / windows, windows } : null;
}

/** P(X >= k) for X ~ Binomial(n, p). */
export function binomialUpperTail(n: number, k: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let pmf = (1 - p) ** n; // P(X = 0)
  let cdf = k > 0 ? pmf : 0; // accumulates P(X <= k-1)
  for (let i = 1; i < k; i++) {
    pmf *= ((n - i + 1) / i) * (p / (1 - p));
    cdf += pmf;
  }
  return Math.min(1, Math.max(0, 1 - cdf));
}

export type Contrast = { n: number; k: number; baseRate: number; p: number; needed: number; ready: boolean; underReview: boolean };

/** One-sided contrast of `k` hits in `n` mature episodes against the (mean) base rate. */
export function contrast(n: number, k: number, baseRateMean: number): Contrast {
  const needed = PARAMS.tracking.review_min_sell_episodes;
  const p = binomialUpperTail(n, k, baseRateMean);
  const ready = n >= needed;
  return { n, k, baseRate: baseRateMean, p, needed, ready, underReview: ready && p > PARAMS.tracking.review_alpha };
}

// --- the table of results -------------------------------------------------------------------------

export type MeasuredAnalysis = AnalysisPoint & { profile: "nucleo" | "radar" | "libre" };
export type OutcomeRow = {
  profile: string;
  verdict: string;
  weeks: number;
  episodes: number; // all episodes of that verdict
  mature: number; // with the window complete
  hits: number; // asset lagged the benchmark
  avgExcessPp: number | null; // mean (asset - benchmark) return, percentage points
  avgMfePct: number | null;
  avgMaePct: number | null;
};
export type Measurement = { rows: OutcomeRow[]; contrast: Contrast | null; pending: string[] };

const mean = (x: number[]) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : null);

/**
 * `series`: EUR price series per instrument; `bench`: benchmark in EUR. Only LIBRE and RADAR verdicts are
 * measured (NUCLEO's verdicts say where to put a contribution, not that the price will fall). MANTENER is
 * reported as a distribution (hits are not read as success there).
 */
export function measure(analyses: MeasuredAnalysis[], series: Map<string, Pt[]>, bench: Pt[], closedOn: ReadonlyMap<string, string> = new Map()): Measurement {
  const measured = analyses.filter((a) => a.profile !== "nucleo");
  const profileOf = new Map(measured.map((a) => [a.position, a.profile]));
  const rows: OutcomeRow[] = [];
  const pending: string[] = [];
  let cn = 0;
  let ck = 0;
  const bases: number[] = [];

  for (const verdict of ["VENDER", "REDUCIR", "MANTENER"]) {
    const eps =
      verdict === "MANTENER"
        ? measured.filter((a) => a.verdict === "MANTENER").map((a) => ({ position: a.position, start: a.date }))
        : sellEpisodes(measured.map((a) => ({ position: a.position, date: a.date, verdict: a.verdict })), closedOn, verdict);
    for (const profile of ["libre", "radar"]) {
      const mine = eps.filter((e) => profileOf.get(e.position) === profile);
      if (!mine.length) continue;
      for (const weeks of HORIZONS) {
        let mature = 0;
        let hits = 0;
        const ex: number[] = [], mfe: number[] = [], mae: number[] = [];
        for (const e of mine) {
          const a = forward(series.get(e.position) ?? [], e.start, weeks);
          const b = forward(bench, e.start, weeks);
          if (!a || !b) continue;
          mature++;
          if (a.ret < b.ret) hits++;
          ex.push((a.ret - b.ret) * 100);
          mfe.push(a.mfe * 100);
          mae.push(a.mae * 100);
          if (verdict === "VENDER" && weeks === 13) {
            const br = baseRate(series.get(e.position) ?? [], bench, e.start);
            if (br) {
              cn++;
              if (a.ret < b.ret) ck++;
              bases.push(br.rate);
            }
          }
        }
        rows.push({ profile, verdict, weeks, episodes: mine.length, mature, hits, avgExcessPp: mean(ex), avgMfePct: mean(mfe), avgMaePct: mean(mae) });
      }
    }
  }
  const baseMean = mean(bases);
  if (!bench.length) pending.push("sin serie del benchmark (SPY): pulsa «Actualizar precios»");
  return { rows, contrast: baseMean === null ? null : contrast(cn, ck, baseMean), pending };
}
