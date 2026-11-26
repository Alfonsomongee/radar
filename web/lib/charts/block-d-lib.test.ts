import { describe, expect, it } from "vitest";
import { activeFor, ALL_INDICATORS, defaultChartState, INDICATOR_CATEGORIES, INDICATOR_LABEL, INDICATOR_NOTE, isAvailable, notApplicable, parseChartState, serializeChartState } from "./chart-state";
import { computeIndicators } from "./compute";
import { lcg } from "./indicators/bars.test-util";
import { applyPreset } from "./presets";
import { buildReadouts } from "./readouts";
import type { Bar } from "./types";

const DAY = 86_400;
const T0 = Date.parse("2023-01-02T00:00:00Z") / 1000;
function ohlc(n: number, seed: number, step = DAY): Bar[] {
  const r = lcg(seed);
  const out: Bar[] = [];
  let prev = 100;
  for (let i = 0; i < n; i++) {
    const o = prev * Math.exp((r() - 0.5) * 0.02);
    const c = o * Math.exp((r() - 0.5) * 0.03);
    out.push({ t: T0 + i * step, o, h: Math.max(o, c) * Math.exp(r() * 0.01), l: Math.min(o, c) * Math.exp(-r() * 0.01), c, v: 1_000_000 * (0.5 + r()) });
    prev = c;
  }
  return out;
}

describe("block D: the three new panels in the menu", () => {
  const ids = ["shext", "bres", "tail"] as const;
  it("each one is listed once, labelled and explained, in the quantitative group", () => {
    const listed = INDICATOR_CATEGORIES.flatMap((c) => c.groups.flatMap((g) => g.ids));
    for (const id of ids) {
      expect(listed.filter((x) => x === id)).toHaveLength(1);
      expect(INDICATOR_LABEL[id]).toBeTruthy();
      expect(INDICATOR_NOTE[id]).toBeTruthy();
      expect(ALL_INDICATORS).toContain(id);
    }
    expect(INDICATOR_CATEGORIES[2]?.groups.find((g) => g.title === "Cuantitativos (empíricos)")?.ids).toEqual(expect.arrayContaining([...ids]));
  });

  it("applicability: 1D / 1W only; the residual panel is stock-only", () => {
    for (const id of ["shext", "tail"] as const) {
      expect(notApplicable(id, "stock", "1d")).toBeNull();
      expect(notApplicable(id, "stock", "1w")).toBeNull();
      expect(notApplicable(id, "crypto", "1w")).toBeNull();
      expect(notApplicable(id, "stock", "15m")).toMatch(/1D \/ 1W/);
    }
    expect(notApplicable("bres", "stock", "1w")).toBeNull();
    expect(notApplicable("bres", "stock", "4h")).toMatch(/acciones/);
    expect(isAvailable("bres", "crypto")).toBe(false);
    expect(parseChartState({ ind: "bres,tail,shext" }, "BTCUSDT").ind).toEqual(["tail", "shext"]);
    expect([...activeFor(["shext", "bres", "tail"], "stock", "1h")]).toEqual([]);
  });
});

describe("block D: compute and readouts", () => {
  const bars = ohlc(320, 4);
  const bench = ohlc(320, 5);
  const base = { bars, tf: "1d" as const, kind: "stock" as const, cvd: "continuous" as const, ats: 2 as const, bench, coinbase: null, symbol: "NVDA" };

  it("only the switched-on panels are computed", () => {
    const off = computeIndicators({ ...base, active: new Set(["sma50"]) });
    expect(off.shext ?? off.bres ?? off.tail).toBeUndefined();
    const on = computeIndicators({ ...base, active: new Set(["shext", "bres", "tail", "tsmom", "arm", "ovid"]) });
    expect(on.shext?.k).toBe(5);
    expect(on.bres?.params.betaWindowW).toBe(126);
    expect(on.tail?.maxReturnMean.at(-1)).not.toBeNull();
    expect(on.arm?.arSpreadZ.at(-1)).not.toBeUndefined();
    expect(on.ovid?.tugZ).toHaveLength(bars.length);
  });

  it("weekly timeframe uses the weekly parameters and the weekly joining key", () => {
    const wk = ohlc(200, 6, 7 * DAY);
    const wb = ohlc(200, 7, 7 * DAY);
    const c = computeIndicators({ ...base, bars: wk, bench: wb, tf: "1w", active: new Set(["shext", "bres", "tail", "tsmom"]) });
    expect(c.shext?.k).toBe(4);
    expect(c.bres?.params.betaWindowW).toBe(52);
    expect(c.bres?.joined).toBe(200);
    expect(c.tsmom?.tf).toBe("1w");
    expect(c.tail?.maxReturnMean.findIndex((v) => v !== null)).toBe(26);
  });

  it("intraday timeframes compute none of them", () => {
    const c = computeIndicators({ ...base, tf: "15m", active: new Set(["shext", "bres", "tail"]) });
    expect(c.shext ?? c.bres ?? c.tail).toBeUndefined();
  });

  it("the readouts name each panel and keep the TSMOM weight long-only for equities", () => {
    const c = computeIndicators({ ...base, active: new Set(["shext", "bres", "tail", "tsmom"]) });
    const r = buildReadouts(bars, c, bars.length - 1, { benchLabel: "SPY" });
    const byId = Object.fromEntries(r.map((x) => [x.id, x]));
    expect(byId.shext?.value).toMatch(/z [+−-]?\d/);
    expect(byId.bres?.label).toBe("Beta vs SPY");
    expect(byId.tail?.value).toMatch(/MAX .* % · p\d+/);
    expect(byId.tsmom?.hint).toMatch(/\[0, 1\]/);
    expect(byId.tsmom?.label).toBe("TSMOM 1D");
  });
});

describe("block D: the weekly and daily quantitative presets", () => {
  it("Cuantitativo · 1W: weekly ribbon 21/30/50, TSMOM, Yang-Zhang, residual momentum for stocks and abnormal volume for ETFs, plus the signal layer", () => {
    const stock = applyPreset("q1w", { ...defaultChartState("NVDA"), tf: "1d" }, "NVDA");
    expect(stock.patch).toMatchObject({ tf: "1w" });
    expect(stock.patch.ind).toEqual(["ema21", "sma30", "sma50", "tsmom", "volreg", "bres", "qsig"]);
    expect(stock.server).toBe(true);
    const etf = applyPreset("q1w", defaultChartState("SPY"), "SPY");
    expect(etf.patch.ind).toEqual(["ema21", "sma30", "sma50", "tsmom", "volreg", "advol", "qsig"]);
  });
  it("Cuantitativo · 1D: ribbon 20/21/50/200, ATR stop, short extension, abnormal volume, tail risk for stocks and Yang-Zhang for ETFs, plus the signal layer", () => {
    const stock = applyPreset("q1d", { ...defaultChartState("NVDA"), tf: "1w" }, "NVDA");
    expect(stock.patch).toMatchObject({ tf: "1d" });
    expect(stock.patch.ind).toEqual(["sma20", "ema21", "sma50", "sma200", "ats", "shext", "advol", "tail", "qsig"]);
    const etf = applyPreset("q1d", defaultChartState("QQQ"), "QQQ");
    expect(etf.patch.ind).toEqual(["sma20", "ema21", "sma50", "sma200", "ats", "shext", "advol", "volreg", "qsig"]);
  });
  it("Limpio and the earlier presets are untouched and the signal layer is off by default", () => {
    expect(applyPreset("clean", defaultChartState("NVDA"), "NVDA").patch).toEqual({ ind: [] });
    expect(defaultChartState("NVDA").ind).not.toContain("qsig");
    for (const id of ["macro", "exec", "intraday", "quant"] as const) expect(applyPreset(id, defaultChartState("NVDA"), "NVDA").patch.ind).not.toContain("qsig");
    expect(applyPreset("btc", defaultChartState("BTCUSDT"), "BTCUSDT").patch.ind).toEqual(["sma20", "ema21", "sma50", "sma200", "gc", "wt", "prem"]);
  });
  it("a crypto symbol never gets the stock-only layer or panels, whatever the preset", () => {
    for (const id of ["q1w", "q1d"] as const) {
      const ind = applyPreset(id, defaultChartState("BTCUSDT"), "BTCUSDT").patch.ind ?? [];
      expect(ind).not.toContain("qsig");
      expect(ind).not.toContain("bres");
    }
  });
});

describe("block D: the signal-layer menu entry", () => {
  it("lives in the canvas category (Contexto), stock-only, 1D / 1W only, and the id survives the URL", () => {
    expect(INDICATOR_CATEGORIES[1]?.groups.find((g) => g.title === "Contexto")?.ids).toContain("qsig");
    expect(INDICATOR_LABEL.qsig).toBe("Señal cuantitativa (1W/1D · solo visual)");
    expect(INDICATOR_NOTE.qsig).toMatch(/No son órdenes/);
    expect(isAvailable("qsig", "crypto")).toBe(false);
    expect(notApplicable("qsig", "stock", "1d")).toBeNull();
    expect(notApplicable("qsig", "stock", "1w")).toBeNull();
    expect(notApplicable("qsig", "stock", "1h")).toBe("Solo acciones 1D / 1W");
    expect(notApplicable("qsig", "stock", "1M")).toBe("Solo acciones 1D / 1W");
    expect([...activeFor(["qsig", "sig"], "stock", "4h")]).toEqual(["sig"]);
    const s = { ...defaultChartState("NVDA"), ind: ["sma50", "qsig"] as never };
    expect(parseChartState(new URLSearchParams(serializeChartState(s, "NVDA")), "NVDA").ind).toEqual(["sma50", "qsig"]);
  });
});
