import { describe, expect, it } from "vitest";
import { sellEpisodes } from "./episodes";
import { analyzeNucleo, type NucleoInput } from "./nucleo";
import { nearTrigger, proximityStop, proximityX4, proximityX5, proximityX6, proximityX7, proximityX8, radarVerdict } from "./radar";

const fund = (id: string, weightPct: number, targetPct: number | null, over: Partial<NucleoInput> = {}): NucleoInput => ({ id, weightPct, targetPct, navAgeDays: 1, costIncident: false, ...over });
const byId = (r: ReturnType<typeof analyzeNucleo>) => Object.fromEntries(r.map((x) => [x.id, x]));

describe("NUCLEO (ANALYZER §2)", () => {
  it("one fund +6 pp over target and another -3 pp under: REVISAR and APORTAR_AQUI (§8)", () => {
    const r = byId(analyzeNucleo([fund("a", 56, 50), fund("b", 27, 30)]));
    expect([r.a?.verdict, r.a?.rule]).toEqual(["REVISAR", "N2"]);
    expect([r.b?.verdict, r.b?.rule]).toEqual(["APORTAR_AQUI", "N1"]);
  });

  it("bands are strict: exactly -2 pp or +5 pp stays MANTENER", () => {
    const r = byId(analyzeNucleo([fund("a", 48, 50), fund("b", 55, 50)]));
    expect([r.a?.verdict, r.b?.verdict]).toEqual(["MANTENER", "MANTENER"]);
    const r2 = byId(analyzeNucleo([fund("a", 47.9, 50), fund("b", 55.1, 50)]));
    expect([r2.a?.verdict, r2.b?.verdict]).toEqual(["APORTAR_AQUI", "REVISAR"]);
  });

  it("only the most underweight fund receives the contribution", () => {
    const r = byId(analyzeNucleo([fund("a", 40, 50), fund("b", 45, 50), fund("c", 15, 0)]));
    expect(r.a?.verdict).toBe("APORTAR_AQUI");
    expect(r.b?.verdict).toBe("MANTENER");
  });

  it("precedence N3 > N4 > N5 > N2 > N1", () => {
    expect(analyzeNucleo([fund("a", 70, 50, { navAgeDays: 6, costIncident: true })])[0]?.rule).toBe("N3");
    expect(analyzeNucleo([fund("a", 70, 50, { navAgeDays: null })])[0]?.rule).toBe("N3");
    expect(analyzeNucleo([fund("a", 70, 50, { costIncident: true })])[0]?.rule).toBe("N4");
    expect(analyzeNucleo([fund("a", 70, null)])[0]?.rule).toBe("N5");
    expect(analyzeNucleo([fund("a", 70, 50)])[0]?.rule).toBe("N2");
    expect(analyzeNucleo([fund("a", 5, 50, { navAgeDays: 5 })])[0]?.rule).toBe("N1"); // 5 days is still fresh
  });

  it("property: NUCLEO never returns VENDER", () => {
    for (let w = 0; w <= 100; w += 5) for (let t = 0; t <= 100; t += 10) {
      for (const f of analyzeNucleo([fund("a", w, t), fund("b", 100 - w, 100 - t, { navAgeDays: 9 })])) expect(["MANTENER", "APORTAR_AQUI", "REVISAR"]).toContain(f.verdict);
    }
  });
});

describe("RADAR (ANALYZER §3)", () => {
  it("X4 alone reduces; X4 with a watched X6 still reduces; adding X1 sells (§8 precedence)", () => {
    expect(radarVerdict(["X4"])).toEqual({ verdict: "REDUCIR", rule: "X4" });
    expect(radarVerdict([])).toEqual({ verdict: "MANTENER", rule: null });
    expect(radarVerdict(["X4", "X1"])).toEqual({ verdict: "VENDER", rule: "X1" });
  });
  it("precedence X1/X2 > X5 > X4 > X7 > X6 > X8", () => {
    expect(radarVerdict(["X8", "X6", "X7", "X4", "X5", "X2"]).rule).toBe("X2");
    expect(radarVerdict(["X8", "X6", "X7", "X4", "X5"]).rule).toBe("X5");
    expect(radarVerdict(["X8", "X6", "X7", "X4"])).toEqual({ verdict: "REDUCIR", rule: "X4" });
    expect(radarVerdict(["X8", "X6", "X7"]).rule).toBe("X7");
    expect(radarVerdict(["X8", "X6"]).rule).toBe("X6");
    expect(radarVerdict(["X8"])).toEqual({ verdict: "VENDER", rule: "X8" });
  });
  it("never emits AÑADIR", () => {
    for (const set of [[], ["X1"], ["X4"], ["X8", "X6"]] as const) expect(["MANTENER", "REDUCIR", "VENDER"]).toContain(radarVerdict([...set]).verdict);
  });
  it("proximities follow the §3 table", () => {
    expect(proximityStop(100, 90, 100, 90)).toBe(0); // at the entry
    expect(proximityStop(105, 90, 100, 90)).toBe(0); // above the entry
    expect(proximityStop(95, 90, 100, 90)).toBeCloseTo(0.5);
    expect(proximityStop(90, 90, 100, 90)).toBe(1);
    expect(proximityStop(80, 90, 100, 90)).toBe(1); // capped
    expect(proximityX4(1, 0.5)).toBe(1);
    expect(proximityX4(3, 0.5)).toBeCloseTo(0.4);
    expect(proximityX4(1, 1)).toBe(0);
    expect(proximityX4(null, 0)).toBe(0);
    expect(proximityX5(29)).toBe(1);
    expect(proximityX5(40)).toBeCloseTo(0.5);
    expect(proximityX5(60)).toBe(0);
    expect([proximityX6(30, 2), proximityX6(30, 1), proximityX6(50, 0)]).toEqual([1, 0.75, 0.5]);
    expect([proximityX7(90, 100, 2), proximityX7(90, 100, 1)]).toEqual([1, 0.75]);
    expect(proximityX7(105, 100, 0)).toBeCloseTo(0.5);
    expect(proximityX8(20, 0.5, 10)).toBeCloseTo(0.5); // 20/40 beats 10/52
    expect(proximityX8(20, 1.5, 26)).toBeCloseTo(0.5); // MFE >= 1R: only the review clock counts
  });
  it("flags the rules above 0.75, closest first", () => {
    expect(nearTrigger({ X1: 0.8, X4: 0.75, X6: 0.95, X8: 0.1 })).toEqual([
      { rule: "X6", proximity: 0.95 },
      { rule: "X1", proximity: 0.8 },
    ]);
  });
});

describe("sell episodes (ANALYZER §7, §8)", () => {
  const seq = (verdicts: string[], position = "p") => verdicts.map((verdict, i) => ({ position, date: `2026-01-${String(i + 1).padStart(2, "0")}`, verdict }));
  it("VENDER on days 1, 2 and 3 is ONE episode from day 1", () => {
    expect(sellEpisodes(seq(["VENDER", "VENDER", "VENDER"]))).toEqual([{ position: "p", start: "2026-01-01", end: null, analyses: 3 }]);
  });
  it("VENDER, MANTENER, VENDER are TWO episodes", () => {
    const e = sellEpisodes(seq(["VENDER", "MANTENER", "VENDER"]));
    expect(e).toHaveLength(2);
    expect([e[0]?.end, e[1]?.start]).toEqual(["2026-01-02", "2026-01-03"]);
  });
  it("VENDER, REDUCIR, VENDER with no MANTENER is ONE episode", () => {
    expect(sellEpisodes(seq(["VENDER", "REDUCIR", "VENDER"]))).toHaveLength(1);
    expect(sellEpisodes(seq(["VENDER", "VIGILAR", "VENDER"]))).toHaveLength(1);
  });
  it("a closed position ends its episode; later analyses are ignored and a new position starts its own", () => {
    const a = [...seq(["VENDER", "VENDER", "VENDER"]), ...seq(["VENDER"], "q")];
    const e = sellEpisodes(a, new Map([["p", "2026-01-02"]]));
    expect(e.find((x) => x.position === "p")).toEqual({ position: "p", start: "2026-01-01", end: "2026-01-02", analyses: 2 });
    expect(e.filter((x) => x.position === "q")).toHaveLength(1);
    expect(e).toHaveLength(2);
  });
  it("is independent of the input order and never counts non-VENDER positions", () => {
    const rows = seq(["VENDER", "VENDER", "MANTENER", "VENDER"]);
    expect(sellEpisodes([...rows].reverse())).toEqual(sellEpisodes(rows));
    expect(sellEpisodes(seq(["MANTENER", "VIGILAR", "REDUCIR"]))).toEqual([]);
  });
});
