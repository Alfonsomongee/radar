import { describe, expect, it } from "vitest";
import { ALL_INDICATORS, CANVAS_IDS, defaultChartState, INDICATOR_CATEGORIES, INDICATOR_LABEL, isAvailable, MAX_ANCHORS, OVERLAY_IDS, PANE_IDS, parseChartState, serializeChartState, toggleGroup, toggleIndicator } from "./chart-state";
import { ts } from "./fixture.test-util";
import { riskHud } from "./hud";
import { fromCloses, linear, walk } from "./indicators/bars.test-util";
import { computeLayers } from "./layers";
import { applyPreset, PRESETS, type PresetId, presetsFor } from "./presets";

describe("indicator menu: categories cover every indicator exactly once", () => {
  const listed = INDICATOR_CATEGORIES.flatMap((c) => c.groups.flatMap((g) => g.ids));

  it("every id is in the menu once and has a Spanish label", () => {
    expect([...listed].sort()).toEqual([...ALL_INDICATORS].sort());
    expect(new Set(listed).size).toBe(listed.length);
    for (const id of ALL_INDICATORS) expect(INDICATOR_LABEL[id], id).toBeTruthy();
  });

  it("the three categories are Overlays, Estructura / Canvas and Paneles inferiores, with the SMC and ribbon sub-layers inside", () => {
    expect(INDICATOR_CATEGORIES.map((c) => c.title)).toEqual(["Overlays", "Estructura / Canvas", "Paneles inferiores"]);
    const ids = (cat: string) => INDICATOR_CATEGORIES.find((c) => c.id === cat)!.groups.flatMap((g) => g.ids);
    expect([...ids("overlays")].sort()).toEqual([...OVERLAY_IDS].sort());
    expect([...ids("canvas")].sort()).toEqual([...CANVAS_IDS].sort());
    expect([...ids("panes")].sort()).toEqual([...PANE_IDS].sort());
    expect(INDICATOR_CATEGORIES[1]!.groups.find((g) => g.title === "SMC Lite")?.ids).toEqual(["smc_bos", "smc_strong", "smc_fvg", "smc_ob"]);
    expect(INDICATOR_CATEGORIES[0]!.groups[0]!.ids).toEqual(["sma20", "ema21", "sma30", "sma50", "sma200", "bmsb"]);
  });

  it("any indicator can be switched freely at any time, one by one or by group", () => {
    let ind = defaultChartState("NVDA").ind;
    ind = toggleIndicator(ind, "smc_fvg");
    expect(ind).toContain("smc_fvg");
    ind = toggleIndicator(ind, "sma50");
    expect(ind).not.toContain("sma50");
    const smc = INDICATOR_CATEGORIES[1]!.groups.find((g) => g.title === "SMC Lite")!.ids;
    ind = toggleGroup(ind, smc, "stock");
    expect(smc.every((id) => ind.includes(id))).toBe(true);
    ind = toggleGroup(ind, smc, "stock");
    expect(smc.some((id) => ind.includes(id))).toBe(false);
    expect(toggleGroup([], ["prem", "rvol"], "stock")).toEqual(["rvol"]); // unavailable ids are skipped
  });

  it("premium is crypto-only and radar signals are stock-only", () => {
    expect(isAvailable("prem", "stock")).toBe(false);
    expect(isAvailable("sig", "crypto")).toBe(false);
    expect(parseChartState({ ind: "sig,prem,smc_fvg" }, "BTCUSDT").ind).toEqual(["prem", "smc_fvg"]);
    expect(parseChartState({ ind: "sig,prem,smc_fvg" }, "NVDA").ind).toEqual(["sig", "smc_fvg"]);
  });
});

describe("URL state of block B", () => {
  it("anchors, volume-profile range and pane height round-trip; junk is dropped", () => {
    const s = { ...defaultChartState("NVDA"), av: [200, 100], vpm: "fr" as const, vpr: [1000, 2000] as [number, number], ph: "n" as const };
    const back = parseChartState(new URLSearchParams(serializeChartState(s, "NVDA")), "NVDA");
    expect(back.av).toEqual([100, 200]); // sorted
    expect(back).toMatchObject({ vpm: "fr", vpr: [1000, 2000], ph: "n" });
    const bad = parseChartState({ av: "abc,-5,0,3.5,100,100", vpr: "9-3", vpm: "fr", ph: "x" }, "NVDA");
    expect(bad).toMatchObject({ av: [100], vpr: null, vpm: "vr", ph: "c" });
    expect(parseChartState({ av: Array.from({ length: 20 }, (_, i) => i + 1).join(",") }, "NVDA").av).toHaveLength(MAX_ANCHORS);
    expect(serializeChartState(defaultChartState("NVDA"), "NVDA")).toBe("");
  });
});

describe("presets (a quick starting point, never a lock)", () => {
  const stock = defaultChartState("NVDA");
  const run = (id: PresetId, over = {}, symbol = "NVDA") => applyPreset(id, { ...defaultChartState(symbol), ...over }, symbol);

  it("Macro: weekly, full MA ribbon, Mansfield vs SMH and Volume Profile (visible range)", () => {
    const r = run("macro");
    expect(r.patch).toMatchObject({ tf: "1w", bench: "SMH", vpm: "vr" });
    expect(r.patch.ind).toEqual(["sma20", "ema21", "sma30", "sma50", "sma200", "rs", "vp"]);
    expect(r.server).toBe(true);
    expect(run("macro", {}, "SMH").patch.bench).toBe("SPY"); // never a benchmark against itself
  });

  it("Ejecución: SMC + sweeps + AVWAP + CVD + Squeeze + ATR + HUD, keeping 1D or 4H", () => {
    expect(run("exec").patch.ind).toEqual(["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep", "avwap", "avb1", "cvd", "sqz", "atr", "hud"]);
    expect(run("exec", { tf: "4h" }).patch.tf).toBe("4h");
    expect(run("exec", { tf: "1w" }).patch.tf).toBe("1d");
    expect(run("exec", { tf: "4h" }).server).toBe(false);
    expect(run("exec", { tf: "1w" }).server).toBe(true);
  });

  it("BTC Ciclo: log scale, ribbon 20/21/50/200, Gaussian, WaveTrend + Money Flow, Coinbase Premium; keeps 3M/1M/1W", () => {
    const r = run("btc", { tf: "1M" }, "BTCUSDT");
    expect(r.patch).toMatchObject({ tf: "1M", scale: "log" });
    expect(r.patch.ind).toEqual(["sma20", "ema21", "sma50", "sma200", "gc", "wt", "prem"]);
    expect(run("btc", { tf: "4h" }, "BTCUSDT").patch.tf).toBe("1w");
    expect(r.server).toBe(false); // crypto never asks the server
  });

  it("Intradía: Volume Profile, RVOL, CVD, ATR, HUD and the 20/21 averages on 5m/15m", () => {
    expect(run("intraday").patch).toMatchObject({ tf: "5m", vpm: "vr" });
    expect(run("intraday").patch.ind).toEqual(["sma20", "ema21", "vp", "rvol", "cvd", "atr", "hud"]);
    expect(run("intraday", { tf: "15m" }).patch.tf).toBe("15m");
  });

  it("Limpio switches every indicator and layer off, keeping only candles (and the timeframe)", () => {
    const r = run("clean", { ind: [...ALL_INDICATORS], tf: "4h" });
    expect(r.patch).toEqual({ ind: [] });
    expect(r.server).toBe(false);
  });

  it("applying a preset REPLACES the indicator list: nothing is left from the previous state", () => {
    const before = { ...stock, ind: ["bb", "gc", "wt", "sqz", "smc_fvg", "prem"] as never };
    const after = { ...before, ...applyPreset("intraday", before, "NVDA").patch };
    expect(after.ind).not.toContain("bb");
    expect(after.ind).not.toContain("wt");
    expect(after.ind).not.toContain("smc_fvg");
    expect(after.ind).toEqual(["sma20", "ema21", "vp", "rvol", "cvd", "atr", "hud"]);
  });

  it("after a preset every indicator is still freely switchable (and the anchors are untouched)", () => {
    const state = { ...stock, av: [100, 200] };
    const after = { ...state, ...applyPreset("macro", state, "NVDA").patch };
    expect(after.av).toEqual([100, 200]);
    const free = toggleIndicator(toggleIndicator(after.ind, "wt"), "rs");
    expect(free).toContain("wt");
    expect(free).not.toContain("rs");
  });

  it("offers only the presets that make sense for the asset", () => {
    expect(presetsFor("stock").map((p) => p.id)).toEqual(["macro", "exec", "intraday", "quant", "q1w", "q1d", "clean"]);
    expect(presetsFor("crypto").map((p) => p.id)).toEqual(["btc", "quant", "clean"]);
    // the five original presets keep their labels; block C adds the sixth and block D the two weekly / daily quantitative ones
    expect(PRESETS.map((p) => p.label)).toEqual(["Acciones · Macro (1W)", "Acciones · Ejecución (1D/4H)", "BTC · Ciclo (3M/1M/1W)", "Intradía (5m/15m)", "Cuantitativo (Empírico)", "Cuantitativo · 1W", "Cuantitativo · 1D", "Limpio"]);
  });

  it("never selects an indicator that does not exist for the asset", () => {
    expect(run("btc", {}, "BTCUSDT").patch.ind).toContain("prem");
    expect(run("exec", {}, "BTCUSDT").patch.ind).not.toContain("sig");
  });
});

describe("risk HUD", () => {
  const bars = fromCloses(walk(260, 12, 100), { spread: 1 });

  it("ATR in $ and %, the 1.5x and 2.0x ranges and the distance to SMA50, SMA200 and the last AVWAP", () => {
    const h = riskHud(bars, 98)!;
    const close = bars.at(-1)!.c;
    expect(h.atr!.pct).toBeCloseTo((h.atr!.abs / close) * 100, 10);
    expect(h.ranges.map((r) => r.mult)).toEqual([1.5, 2]);
    expect(h.ranges[0]!.lo).toBeCloseTo(close - 1.5 * h.atr!.abs, 10);
    expect(h.ranges[1]!.hi).toBeCloseTo(close + 2 * h.atr!.abs, 10);
    const sma50 = h.levels.find((l) => l.id === "sma50")!;
    expect(sma50.pct).toBeCloseTo(((close - sma50.price!) / sma50.price!) * 100, 10);
    expect(sma50.atrMult).toBeCloseTo((close - sma50.price!) / h.atr!.abs, 10);
    expect(h.levels.find((l) => l.id === "avwap")).toMatchObject({ price: 98 });
  });

  it("shows nothing (null, an em dash in the UI) for what lacks bars or is not anchored", () => {
    const short = riskHud(fromCloses(walk(60, 2, 100)), null)!;
    expect(short.levels.find((l) => l.id === "sma200")).toMatchObject({ price: null, pct: null, atrMult: null });
    expect(short.levels.find((l) => l.id === "sma50")!.price).not.toBeNull();
    expect(short.levels.find((l) => l.id === "avwap")).toMatchObject({ price: null, pct: null, atrMult: null });
    const tiny = riskHud(fromCloses([10, 11, 12]), null)!;
    expect(tiny.atr).toBeNull();
    expect(tiny.ranges).toEqual([]);
    expect(riskHud([], null)).toBeNull();
  });

  it("a flat series has no ATR to divide by and does not produce Infinity", () => {
    const flat = riskHud(fromCloses(Array(80).fill(50), { spread: 0 }), 50)!;
    expect(flat.atr).toBeNull();
    expect(flat.levels.every((l) => l.atrMult === null)).toBe(true);
    expect(flat.levels.find((l) => l.id === "sma50")!.pct).toBe(0);
  });
});

describe("canvas layers", () => {
  const bars = fromCloses(linear(120, 100, 160), { spread: 1 });
  const on = (...ids: string[]) => new Set(ids) as never;

  it("computes AVWAP only when its layer is on, per anchor, and exposes the latest one for the HUD", () => {
    const a1 = bars[10]!.t;
    const a2 = bars[60]!.t;
    expect(computeLayers(bars, { av: [a1, a2] }, on()).avwaps).toEqual([]);
    const l = computeLayers(bars, { av: [a2, a1] }, on("avwap"));
    expect(l.avwaps.map((x) => x.anchorIndex).sort((x, y) => x - y)).toEqual([10, 60]);
    expect(l.lastAvwap).toBe(l.avwaps.find((x) => x.anchorT === a2)!.avwap.vwap.at(-1));
    expect(computeLayers(bars, { av: [ts("2090-01-01T00:00:00Z")] }, on("avwap")).avwaps).toEqual([]); // anchor after the data
    expect(computeLayers(bars, { av: [] }, on("avwap")).lastAvwap).toBeNull();
  });

  it("runs the SMC analysis only when one of its layers is on", () => {
    expect(computeLayers(bars, { av: [] }, on("sma50")).smc).toBeNull();
    for (const id of ["smc_bos", "smc_strong", "smc_fvg", "smc_ob", "smc_sweep"]) expect(computeLayers(bars, { av: [] }, on(id)).smc, id).not.toBeNull();
    expect(computeLayers([], { av: [] }, on("smc_bos")).smc).toBeNull();
  });
});
