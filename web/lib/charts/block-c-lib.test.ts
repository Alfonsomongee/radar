import { describe, expect, it } from "vitest";
import { activeFor, ALL_INDICATORS, defaultChartState, INDICATOR_CATEGORIES, INDICATOR_LABEL, INDICATOR_NOTE, isAvailable, notApplicable, parseChartState, serializeChartState } from "./chart-state";
import { computeIndicators } from "./compute";
import { riskHud } from "./hud";
import { volRegime } from "./indicators";
import { fromCloses, walk } from "./indicators/bars.test-util";
import { applyPreset, PRESETS, presetsFor } from "./presets";
import { buildReadouts, CVD_ESTIMATE_HINT } from "./readouts";
import { CRYPTO_TFS } from "./timeframes";

describe("block C: menu and availability", () => {
  const quant = ["donch", "volreg", "ovid", "advol", "arm", "tsmom", "isr"] as const;

  it("the seven quantitative indicators are in the menu once, labelled and explained", () => {
    const listed = INDICATOR_CATEGORIES.flatMap((c) => c.groups.flatMap((g) => g.ids));
    for (const id of quant) {
      expect(listed.filter((x) => x === id), id).toHaveLength(1);
      expect(INDICATOR_LABEL[id]).toBeTruthy();
      expect(INDICATOR_NOTE[id], id).toBeTruthy();
    }
    expect(INDICATOR_CATEGORIES[0]?.groups.some((g) => g.ids.includes("donch"))).toBe(true); // overlay
    expect(INDICATOR_CATEGORIES[2]?.groups.some((g) => g.title === "Cuantitativos (empíricos)")).toBe(true);
    expect([...listed].sort()).toEqual([...ALL_INDICATORS].sort());
  });

  it("overnight and the session regime are stock-only; the rest exist for both markets", () => {
    expect(isAvailable("ovid", "crypto")).toBe(false);
    expect(isAvailable("isr", "crypto")).toBe(false);
    for (const id of ["donch", "volreg", "advol", "arm", "tsmom"] as const) expect(isAvailable(id, "crypto")).toBe(true);
    expect(parseChartState({ ind: "ovid,volreg" }, "BTCUSDT").ind).toEqual(["volreg"]);
  });

  it("timeframe applicability: the id stays in the URL but nothing is drawn where it does not apply", () => {
    expect(notApplicable("ovid", "stock", "1d")).toBeNull();
    expect(notApplicable("ovid", "stock", "1w")).toBeNull();
    expect(notApplicable("ovid", "stock", "4h")).toMatch(/1D \/ 1W/);
    expect(notApplicable("isr", "stock", "5m")).toBeNull();
    expect(notApplicable("isr", "stock", "1d")).toMatch(/5m \/ 15m/);
    expect(notApplicable("tsmom", "crypto", "1d")).toBeNull();
    expect(notApplicable("tsmom", "stock", "1w")).toBeNull(); // block D: weekly TSMOM for stocks and ETFs
    expect(notApplicable("tsmom", "crypto", "1w")).toMatch(/1D/);
    expect(notApplicable("tsmom", "stock", "4h")).toMatch(/1D \/ 1W/);
    const s = { ...defaultChartState("NVDA"), tf: "1w" as const, ind: ["ovid", "isr", "tsmom", "volreg"] as never };
    expect([...activeFor(s.ind, "stock", s.tf)]).toEqual(["ovid", "tsmom", "volreg"]);
    const back = parseChartState(new URLSearchParams(serializeChartState(s, "NVDA")), "NVDA");
    expect(back.ind).toEqual(["ovid", "isr", "tsmom", "volreg"]);
  });
});

describe("block C: CVD (Est.) honesty note", () => {
  const bars = fromCloses(walk(60, 3));
  const mk = (b: typeof bars, kind: "stock" | "crypto") => computeIndicators({ bars: b, tf: "1d", kind, active: new Set(["cvd"]), cvd: "continuous", ats: 2, bench: null, coinbase: null });

  it("the estimated stock CVD carries a tooltip that says it is not L2 order flow and points to Amihud", () => {
    const r = buildReadouts(bars, mk(bars, "stock"), 59)[0];
    expect(r?.label).toBe("CVD (Est.)");
    expect(r?.hint).toBe(CVD_ESTIMATE_HINT);
    expect(r?.hint).toMatch(/heurística/);
    expect(r?.hint).toMatch(/L2/);
    expect(r?.hint).toMatch(/Amihud/);
    expect(INDICATOR_NOTE.cvd).toMatch(/Amihud/);
  });
  it("the real Binance CVD has no such note", () => {
    const real = bars.map((b) => ({ ...b, tb: b.v / 2 }));
    expect(buildReadouts(real, mk(real, "crypto"), 59)[0]?.hint).toBeUndefined();
  });
});

describe("block C: presets", () => {
  it("'Cuantitativo (Empírico)' is the sixth preset, daily, with the five orthogonal indicators; every previous preset is unchanged", () => {
    expect(PRESETS.map((p) => p.id)).toEqual(["macro", "exec", "btc", "intraday", "quant", "q1w", "q1d", "clean"]); // block D adds q1w and q1d
    const r = applyPreset("quant", { ...defaultChartState("NVDA"), tf: "1w" }, "NVDA");
    expect(r.patch).toMatchObject({ tf: "1d" });
    expect(r.patch.ind).toEqual(["sma200", "donch", "volreg", "advol", "ovid"]);
    expect(r.server).toBe(true);
    expect(applyPreset("macro", defaultChartState("NVDA"), "NVDA").patch.ind).toEqual(["sma20", "ema21", "sma30", "sma50", "sma200", "rs", "vp"]);
    expect(applyPreset("intraday", defaultChartState("NVDA"), "NVDA").patch.ind).toEqual(["sma20", "ema21", "vp", "rvol", "cvd", "atr", "hud"]);
  });
  it("it stays editable: nothing is locked after applying it", () => {
    const r = applyPreset("quant", defaultChartState("NVDA"), "NVDA");
    const next = { ...defaultChartState("NVDA"), ...r.patch };
    expect(parseChartState(new URLSearchParams(serializeChartState({ ...next, ind: [...next.ind, "smc_bos"] }, "NVDA")), "NVDA").ind).toContain("smc_bos");
  });
});

describe("presets from /graficos/BTCUSDT never leave crypto mode or the log scale", () => {
  const sym = "BTCUSDT";
  it("every preset, offered or not, yields a crypto timeframe and keeps the log scale", () => {
    for (const p of PRESETS) {
      for (const tf of CRYPTO_TFS) {
        const s = { ...defaultChartState(sym), tf, scale: "log" as const };
        const { patch } = applyPreset(p.id, s, sym);
        const next = { ...s, ...patch };
        expect(CRYPTO_TFS, `${p.id} from ${tf}`).toContain(next.tf);
        expect(next.scale, p.id).toBe("log");
        expect(next.ind.every((id) => isAvailable(id, "crypto")), p.id).toBe(true);
        const round = parseChartState(new URLSearchParams(serializeChartState(next, sym)), sym);
        expect(round.tf).toBe(next.tf);
        expect(round.scale).toBe("log");
        expect(round.ind).toEqual(next.ind);
      }
    }
  });
  it("the presets offered on crypto are BTC, Cuantitativo and Limpio; applying them in sequence does not degrade the state", () => {
    expect(presetsFor("crypto").map((p) => p.id)).toEqual(["btc", "quant", "clean"]);
    let s = defaultChartState(sym);
    for (const id of ["btc", "quant", "clean", "btc"] as const) s = { ...s, ...applyPreset(id, s, sym).patch };
    expect(s.scale).toBe("log");
    expect(CRYPTO_TFS).toContain(s.tf);
    expect(applyPreset("quant", defaultChartState(sym), sym).patch.ind).toEqual(["sma200", "donch", "volreg", "advol"]); // no overnight on crypto
    expect(applyPreset("btc", defaultChartState(sym), sym).server).toBe(false); // crypto never asks the server
  });
  it("a stock preset forced onto crypto cannot leave a stock-only timeframe behind", () => {
    const s = { ...defaultChartState(sym), tf: "1w" as const };
    expect(applyPreset("intraday", s, sym).patch.tf).toBe("1w");
    expect(applyPreset("exec", s, sym).patch.tf).toBe("1d");
  });
  it("stocks are untouched by the crypto guard: they keep their scale", () => {
    expect(applyPreset("quant", defaultChartState("NVDA"), "NVDA").patch.scale).toBeUndefined();
  });
});

describe("block C: risk HUD volatility line", () => {
  const bars = fromCloses(walk(80, 5));
  it("shows the annualised YZ volatility and its percentile when there is enough history, and null otherwise", () => {
    const reg = volRegime(bars, { tf: "1d", kind: "stock" });
    const hud = riskHud(bars, null, reg)!;
    expect(hud.vol?.estimator).toBe("YZ");
    expect(hud.vol?.annualPct).toBeCloseTo((reg.values.at(-1) as number) * 100, 10);
    expect(riskHud(bars, null)?.vol).toBeNull();
    expect(riskHud(bars.slice(0, 10), null, volRegime(bars.slice(0, 10), { tf: "1d", kind: "stock" }))?.vol).toBeNull();
  });
  it("uses GK on intraday timeframes", () => {
    expect(riskHud(bars, null, volRegime(bars, { tf: "15m", kind: "stock" }))?.vol?.estimator).toBe("GK");
  });
});

describe("block C: compute wires the seven modules and only when switched on", () => {
  const bars = fromCloses(walk(320, 11), { volume: 5000 });
  const base = { bars, tf: "1d" as const, kind: "stock" as const, cvd: "continuous" as const, ats: 2 as const, bench: null, coinbase: null, symbol: "NVDA" };
  it("computes exactly what is active", () => {
    const off = computeIndicators({ ...base, active: new Set(["sma50"]) });
    expect(off.donch ?? off.volreg ?? off.ovid ?? off.advol ?? off.arm ?? off.tsmom ?? off.isr).toBeUndefined();
    const on = computeIndicators({ ...base, active: new Set(["donch", "volreg", "ovid", "advol", "arm", "tsmom"]) });
    expect(on.donch?.n).toBe(252);
    expect(on.volreg?.estimator).toBe("YZ");
    expect(on.tsmom?.cls).toBe("SINGLE_STOCK");
    expect(on.ovid && on.advol && on.arm).toBeTruthy();
    expect(on.isr).toBeUndefined(); // not on 1D
    const readouts = buildReadouts(bars, on, 319).map((r) => r.id);
    expect(readouts).toEqual(expect.arrayContaining(["donch", "volreg", "ovid", "advol", "arm", "tsmom"]));
  });
  it("overnight never runs on crypto and the session regime needs 5m / 15m", () => {
    const c = computeIndicators({ ...base, kind: "crypto", symbol: "BTCUSDT", active: new Set(["ovid", "isr", "tsmom"]) });
    expect(c.ovid).toBeUndefined();
    expect(c.isr).toBeUndefined();
    expect(c.tsmom?.cls).toBe("CRYPTO");
    expect(computeIndicators({ ...base, tf: "5m", active: new Set(["isr"]) }).isr?.assetType).toBe("SINGLE_STOCK");
  });
});
