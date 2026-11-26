import { describe, expect, it } from "vitest";
import { lcg } from "../../indicators/bars.test-util";
import type { Bar } from "../../types";
import { evaluateSignalSeries } from "../equitySignalEngine";
import { computeSignalLayer, dailyActions, markersFromActions, signalCard, weeklyActions } from "../layer";
import type { AssetProfile, SignalBar, SignalTimeframe } from "../types";

const DAY = 86_400;
const START = Date.parse("2019-01-01T00:00:00Z") / 1000; // a Tuesday

/** UTC midnight of the i-th business day (Monday to Friday) from START, or of the i-th week's Friday when `weekly`. */
function stamp(i: number, weekly: boolean): number {
  if (weekly) return Date.parse("2018-12-28T00:00:00Z") / 1000 + i * 7 * DAY; // Fridays
  let t = START;
  let left = i;
  while (left > 0) {
    t += DAY;
    const dow = new Date(t * 1000).getUTCDay();
    if (dow !== 0 && dow !== 6) left--;
  }
  return t;
}

/** A trending market with long swings, gaps and volume bursts. */
type MarketOpts = { seed?: number; weekly?: boolean; amp?: number; period?: number; drift?: number; vol?: number };
function market(n: number, opts: MarketOpts = {}): Bar[] {
  const { seed = 1, weekly = false, amp = 0.35 } = opts;
  const period = opts.period ?? (weekly ? 90 : 420);
  const drift = opts.drift ?? (weekly ? 0.003 : 0.0006);
  const vol = opts.vol ?? (weekly ? 0.03 : 0.012);
  const r = lcg(seed);
  const out: Bar[] = [];
  let prevClose = 100;
  for (let i = 0; i < n; i++) {
    const target = 100 * Math.exp(drift * i + amp * Math.sin((2 * Math.PI * i) / period));
    const o = prevClose * Math.exp((r() - 0.5) * vol * 0.6);
    const c = (0.9 * o + 0.1 * target) * Math.exp((r() - 0.5) * vol * 1.4) + 0.03 * (target - o);
    const h = Math.max(o, c) * Math.exp(r() * vol * 0.5);
    const l = Math.min(o, c) * Math.exp(-r() * vol * 0.5);
    const burst = r() < 0.06 ? 3 : 1;
    out.push({ t: stamp(i, weekly), o, h, l, c, v: 1_000_000 * (0.5 + r()) * burst });
    prevClose = c;
  }
  return out;
}
/** `k` extreme candles (+40 % or -40 % per bar, a huge range and volume) stamped after the last bar. */
const appendExtreme = (bars: Bar[], k: number, weekly: boolean, up: boolean): Bar[] => {
  const last = bars[bars.length - 1] as Bar;
  const step = weekly ? 7 * DAY : DAY;
  const tail = Array.from({ length: k }, (_, j): Bar => {
    const p = last.c * (up ? 1.4 : 0.6) ** (j + 1);
    return { t: last.t + (j + 1) * step, o: p, h: p * 1.1, l: p * 0.9, c: p, v: 9e9 };
  });
  return [...bars, ...tail];
};

const CASES: { tf: SignalTimeframe; profile: AssetProfile; weekly: boolean; n: number }[] = [
  { tf: "1W", profile: "INDEX_ETF", weekly: true, n: 420 },
  { tf: "1W", profile: "SINGLE_STOCK", weekly: true, n: 420 },
  { tf: "1D", profile: "INDEX_ETF", weekly: false, n: 1500 },
  { tf: "1D", profile: "SINGLE_STOCK", weekly: false, n: 1500 },
];

describe("the engine produces real signals on a trending market", () => {
  for (const c of CASES) {
    it(`${c.tf} ${c.profile}: warms up, then moves through states with finite numbers only`, () => {
      const bars = market(c.n, { seed: 3, weekly: c.weekly });
      const bench = market(c.n, { seed: 8, weekly: c.weekly, amp: 0.2 });
      const s = evaluateSignalSeries({ bars, bench, tf: c.tf, profile: c.profile });
      expect(s).toHaveLength(bars.length);
      expect(s.slice(0, 30).every((b) => !b.ready)).toBe(true);
      expect(s.at(-1)?.ready).toBe(true);
      const used = new Set(s.filter((b) => b.ready).map((b) => b.state));
      expect(used.has("HOLD")).toBe(true);
      expect(used.size).toBeGreaterThanOrEqual(3);
      for (const b of s) {
        expect(Number.isFinite(b.indicativeWeight)).toBe(true);
        expect(b.indicativeWeight).toBeGreaterThanOrEqual(0);
        expect(b.indicativeWeight).toBeLessThanOrEqual(1);
        if (b.trailingStop !== null) expect(Number.isFinite(b.trailingStop)).toBe(true);
        expect(b.positionMode === "FLAT").toBe(b.trailingStop === null);
        if (b.baseVolWeight !== null) {
          expect(b.baseVolWeight).toBeGreaterThanOrEqual(0.25);
          expect(b.baseVolWeight).toBeLessThanOrEqual(1);
        }
      }
    });
  }
});

describe("point-in-time: a prefix of the series gives exactly the same states", () => {
  for (const c of CASES) {
    it(`${c.tf} ${c.profile}`, () => {
      const bars = market(c.n, { seed: 5, weekly: c.weekly });
      const bench = market(c.n, { seed: 6, weekly: c.weekly, amp: 0.2 });
      const full = evaluateSignalSeries({ bars, bench, tf: c.tf, profile: c.profile });
      for (const k of [Math.floor(c.n * 0.55), Math.floor(c.n * 0.8)]) {
        // the benchmark is passed WHOLE: a state that leaked from the future of the benchmark would differ
        const head = evaluateSignalSeries({ bars: bars.slice(0, k), bench, tf: c.tf, profile: c.profile });
        expect(head).toEqual(full.slice(0, k));
      }
    });
  }
});

describe("no repainting: appending extreme candles never alters a previous state or marker", () => {
  for (const c of CASES) {
    for (const k of [1, 10]) {
      for (const up of [true, false]) {
        it(`${c.tf} ${c.profile} + ${k} ${up ? "spike-up" : "crash"} candle${k > 1 ? "s" : ""}`, () => {
          const bars = market(c.n, { seed: 7, weekly: c.weekly });
          const bench = market(c.n, { seed: 9, weekly: c.weekly, amp: 0.2 });
          const more = appendExtreme(bars, k, c.weekly, up);
          const moreBench = appendExtreme(bench, k, c.weekly, up);
          const a = evaluateSignalSeries({ bars, bench, tf: c.tf, profile: c.profile });
          const b = evaluateSignalSeries({ bars: more, bench: moreBench, tf: c.tf, profile: c.profile });
          expect(b.slice(0, bars.length)).toEqual(a);
          const tf = c.weekly ? ("1w" as const) : ("1d" as const);
          const la = computeSignalLayer({ bars, bench, tf, symbol: c.profile === "INDEX_ETF" ? "SPY" : "NVDA", radar: [] });
          const lb = computeSignalLayer({ bars: more, bench: moreBench, tf, symbol: c.profile === "INDEX_ETF" ? "SPY" : "NVDA", radar: [] });
          expect(la?.markers.length).toBeGreaterThan(0);
          const last = (bars[bars.length - 1] as Bar).t;
          expect(lb?.markers.filter((m) => m.time <= last)).toEqual(la?.markers);
          expect(lb?.aligned?.slice(0, bars.length) ?? null).toEqual(la?.aligned ?? null);
        });
      }
    }
  }
});

describe("the layer: markers, alignment and the HUD card", () => {
  const bars = market(1500, { seed: 11 });
  const bench = market(1500, { seed: 12, amp: 0.2 });
  const radar = [{ date: "2022-03-01", text: "señal", kind: "signal" as const }, { date: "2022-03-03", text: "compra", kind: "fill" as const }, { date: "2022-09-01", text: "stop", kind: "exit" as const }];

  it("1D: markers sit on existing bars, ascending, finite, one per change of action", () => {
    const l = computeSignalLayer({ bars, bench, tf: "1d", symbol: "NVDA", radar });
    expect(l).not.toBeNull();
    const times = new Set(bars.map((b) => b.t));
    const ms = l?.markers ?? [];
    expect(ms.length).toBeGreaterThan(0);
    ms.forEach((m, i) => {
      expect(times.has(m.time)).toBe(true);
      expect(Number.isFinite(m.time)).toBe(true);
      expect(["Compra", "Acumular", "Reducir", "Salida", "Veto"]).toContain(m.action);
      if (i > 0) expect(m.time).toBeGreaterThan((ms[i - 1] as { time: number }).time);
    });
    // consecutive markers are never the same action on adjacent bars
    const idx = ms.map((m) => bars.findIndex((b) => b.t === m.time));
    ms.forEach((m, i) => {
      if (i > 0 && idx[i] === (idx[i - 1] as number) + 1) expect(m.action).not.toBe(ms[i - 1]?.action);
    });
  });

  it("1D: every daily bar of an unwanted week is blocked and its weight is 0", () => {
    const l = computeSignalLayer({ bars, bench, tf: "1d", symbol: "NVDA", radar });
    const blocked = (l?.aligned ?? []).filter((a) => a.regime === "BLOCKED");
    expect(blocked.length).toBeGreaterThan(0);
    for (const a of blocked) {
      expect(a.exposureCap).toBe(0);
      expect(a.weight).toBe(0);
      expect(a.action === "STAY_CASH_WAIT" || a.action === "EXIT_TO_CASH").toBe(true);
      expect(a.vetos).toContain("WEEKLY_BEAR_VETO");
    }
    const active = (l?.aligned ?? []).filter((a) => a.action === "EXECUTE_FULL_ENTRY" || a.action === "EXECUTE_SCALED_ENTRY");
    for (const a of active) expect(a.regime).toBe("ACTIVE");
  });

  it("1D: the weekly reference of every bar is a weekly bar from an EARLIER week", () => {
    const l = computeSignalLayer({ bars, bench, tf: "1d", symbol: "SPY", radar: [] });
    const week = (t: number) => Math.floor((t - ((new Date(t * 1000).getUTCDay() + 6) % 7) * DAY) / DAY);
    for (const a of l?.aligned ?? []) if (a.weeklyRefTime !== null) expect(week(a.weeklyRefTime)).toBeLessThan(week(a.time));
    expect(l?.aligned?.some((a) => a.weeklyRefTime === null)).toBe(true); // the first weeks have no closed week yet
  });

  it("1D alignment is point-in-time too: a prefix of the daily bars aligns the same", () => {
    const full = computeSignalLayer({ bars, bench, tf: "1d", symbol: "NVDA", radar });
    for (const k of [900, 1111, 1333]) {
      const head = computeSignalLayer({ bars: bars.slice(0, k), bench: bench.slice(0, k), tf: "1d", symbol: "NVDA", radar });
      expect(head?.aligned).toEqual(full?.aligned?.slice(0, k));
      expect(head?.markers).toEqual(full?.markers.filter((m) => m.time <= (bars[k - 1] as Bar).t));
    }
  });

  it("an active Radar signal scales a stock entry to the full budget; without it, to 75 %", () => {
    // seed 33 is a market in which the stock does get entries under an active weekly regime
    const stockBars = market(1500, { seed: 33 });
    const stockBench = market(1500, { seed: 133, amp: 0.2 });
    const withRadar = computeSignalLayer({ bars: stockBars, bench: stockBench, tf: "1d", symbol: "NVDA", radar: [{ date: "2019-01-01", text: "señal", kind: "signal" }] });
    const without = computeSignalLayer({ bars: stockBars, bench: stockBench, tf: "1d", symbol: "NVDA", radar: [] });
    const entries = (l: typeof withRadar) => (l?.aligned ?? []).filter((a) => a.action === "EXECUTE_FULL_ENTRY" || a.action === "EXECUTE_SCALED_ENTRY");
    expect(entries(withRadar).length).toBeGreaterThan(0);
    expect(entries(withRadar).every((a) => a.action === "EXECUTE_FULL_ENTRY" && a.radar === "ACTIVE_BULL")).toBe(true);
    expect(entries(without).every((a) => a.action === "EXECUTE_SCALED_ENTRY" && a.radar === "NONE")).toBe(true);
    const etf = computeSignalLayer({ bars, bench: null, tf: "1d", symbol: "SPY", radar });
    expect((etf?.aligned ?? []).every((a) => a.radar === "UNAVAILABLE")).toBe(true);
  });

  it("only 1D and 1W apply", () => {
    for (const tf of ["5m", "15m", "1h", "4h", "1M", "3M"] as const) expect(computeSignalLayer({ bars, bench, tf, symbol: "NVDA", radar })).toBeNull();
    expect(computeSignalLayer({ bars: [], bench: null, tf: "1d", symbol: "NVDA", radar: [] })).toBeNull();
  });

  it("the card reads the bar: weekly reference and note on 1D, plain state on 1W", () => {
    const l = computeSignalLayer({ bars, bench, tf: "1d", symbol: "NVDA", radar });
    const card = signalCard(l as NonNullable<typeof l>, bars.length - 1);
    expect(card?.tf).toBe("1D");
    expect(card?.profileLabel).toBe("Acción individual");
    expect(card?.regime1w?.refDate).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(card?.note).toMatch(/última semana cerrada/);
    expect(card?.weightPct).toBeGreaterThanOrEqual(0);
    expect(card?.weightPct).toBeLessThanOrEqual(100);
    expect(card?.radar).not.toBeNull();
    const w = computeSignalLayer({ bars: market(420, { seed: 2, weekly: true }), bench: null, tf: "1w", symbol: "SPY", radar: [] });
    const wc = signalCard(w as NonNullable<typeof w>, 419);
    expect(wc?.tf).toBe("1W");
    expect(wc?.regime1w).toBeNull();
    expect(wc?.radar).toBeNull();
    expect(signalCard(l as NonNullable<typeof l>, 99_999)).toBeNull();
    expect(signalCard(l as NonNullable<typeof l>, 3)?.state).toBe("Calentando indicadores");
  });

  it("markersFromActions marks a run of the same action once", () => {
    expect(markersFromActions([1, 2, 3, 4, 5, 6], ["Compra", "Compra", null, "Compra", "Reducir", "Reducir"])).toEqual([
      { time: 1, action: "Compra" },
      { time: 4, action: "Compra" },
      { time: 5, action: "Reducir" },
    ]);
  });

  it("an exit marks 'Salida' only when a position was actually open", () => {
    const flatExit = [{ ready: true, state: "RISK_OFF", prevPositionMode: "FLAT" }, { ready: true, state: "RISK_OFF", prevPositionMode: "INVESTED" }, { ready: false, state: "BUY_TREND", prevPositionMode: "FLAT" }] as SignalBar[];
    expect(weeklyActions(flatExit)).toEqual([null, "Salida", null]);
    expect(dailyActions([])).toEqual([]);
  });
});

describe("OHLCV edges", () => {
  const run = (bars: Bar[], tf: SignalTimeframe = "1D", profile: AssetProfile = "SINGLE_STOCK") => evaluateSignalSeries({ bars, bench: null, tf, profile });
  const assertSane = (s: SignalBar[]) => {
    for (const b of s) {
      expect(Number.isFinite(b.indicativeWeight)).toBe(true);
      expect(b.trailingStop === null || Number.isFinite(b.trailingStop)).toBe(true);
      expect(b.baseVolWeight === null || Number.isFinite(b.baseVolWeight)).toBe(true);
    }
  };
  it("empty and short series", () => {
    expect(run([])).toEqual([]);
    const s = run(market(40, { seed: 1 }));
    expect(s.every((b) => !b.ready && b.state === "HOLD")).toBe(true);
  });
  it("a flat series (high = low = open = close) and zero volume never throw or produce NaN", () => {
    const flat: Bar[] = Array.from({ length: 400 }, (_, i) => ({ t: stamp(i, false), o: 50, h: 50, l: 50, c: 50, v: 0 }));
    const s = run(flat);
    assertSane(s);
    expect(s.every((b) => b.state !== "BUY_TREND" && b.state !== "ACCUMULATE")).toBe(true);
    assertSane(run(flat, "1W", "INDEX_ETF"));
  });
  it("zero volume on a moving market blocks the 1D entries that need turnover (η missing) without breaking the rest", () => {
    const m = market(900, { seed: 4 }).map((b) => ({ ...b, v: 0 }));
    const s = run(m, "1D", "INDEX_ETF");
    assertSane(s);
    expect(s.some((b) => b.state === "BUY_TREND" || b.state === "ACCUMULATE")).toBe(false);
  });
  it("a non-positive close or a NaN in the middle leaves the position as it was and nothing becomes NaN", () => {
    const m = market(900, { seed: 4 });
    const holes = m.map((b, i) => (i === 500 ? { ...b, c: 0 } : i === 501 ? { ...b, h: Number.NaN } : b));
    const s = run(holes, "1D", "INDEX_ETF");
    assertSane(s);
    expect(s[500]?.ready).toBe(false);
    expect(s[500]?.positionMode).toBe(s[499]?.positionMode);
  });
  it("huge and tiny prices", () => {
    assertSane(run(market(500, { seed: 2 }).map((b) => ({ ...b, o: b.o * 1e6, h: b.h * 1e6, l: b.l * 1e6, c: b.c * 1e6 }))));
    assertSane(run(market(500, { seed: 2 }).map((b) => ({ ...b, o: b.o * 1e-6, h: b.h * 1e-6, l: b.l * 1e-6, c: b.c * 1e-6 }))));
  });
});
