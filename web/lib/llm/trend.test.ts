import { describe, expect, it } from "vitest";
import { dropSessionWindowFacts, trendFacts, trendGlossaryFacts } from "./trend";

describe("dropSessionWindowFacts (crypto calendar)", () => {
  const tech = { "tec.dist_sma200": -0.1006, "tec.sma200": 63000, "tec.ret_12m": -0.1, "tec.ret_1m": -0.2, "tec.d50_atr": -4, "tec.chandelier_22_3": 70000, "tec.below_high_52w": -0.4, "tec.rsi_day": 23.4, "tec.close": 57141.69, "tec.atr14_pct": 0.03 };
  it("removes the facts that count plain bars with stock labels and keeps the rest", () => {
    const out = dropSessionWindowFacts(tech);
    expect(Object.keys(out).sort()).toEqual(["tec.atr14_pct", "tec.close", "tec.rsi_day"]);
  });
  it("does not mutate its input", () => {
    dropSessionWindowFacts(tech);
    expect(tech["tec.dist_sma200"]).toBe(-0.1006);
  });
});

describe("trendFacts: horizons and distance from the high", () => {
  it("gives the 1, 3 and 12-month returns and the fall from the 12-month high", () => {
    const up = line(300, 100, 300);
    const bars = [...up, ...line(31, 300, 240).slice(1).map((b, i) => ({ ...b, date: new Date(Date.parse(up[299]!.date) + (i + 1) * 86_400_000).toISOString().slice(0, 10) }))];
    const f = trendFacts(bars, false);
    expect(Number(f["tend.rend_1m"])).toBeLessThan(0);
    expect(Number(f["tend.rend_3m"])).toBeDefined();
    expect(Number(f["tend.caida_desde_maximo_12m"])).toBeCloseTo(240 / 300 - 1, 2);
  });
  it("leaves the fall from the high null when there is less than a year of history", () => {
    expect(trendFacts(line(210, 100, 110), false)["tend.caida_desde_maximo_12m"]).toBeNull();
  });
});

/** Daily bars: `n` closes from `from` to `to` in a straight line, dated consecutively from 2025-01-01. */
function line(n: number, from: number, to: number) {
  const day0 = Date.parse("2025-01-01T00:00:00Z");
  return Array.from({ length: n }, (_, i) => ({ date: new Date(day0 + i * 86_400_000).toISOString().slice(0, 10), close: from + ((to - from) * i) / (n - 1) }));
}

describe("trendFacts", () => {
  it("stock in an uptrend: above its 200-session average, positive 12-month return, 'alcista'", () => {
    const f = trendFacts(line(300, 100, 200), false);
    expect(f["tend.ventana_media_dias"]).toBe(200);
    expect(Number(f["tend.dist_media_larga"])).toBeGreaterThan(0);
    expect(Number(f["tend.rend_12m"])).toBeGreaterThan(0);
    expect(String(f["tend.estado"])).toMatch(/^alcista/);
  });

  it("stock in a downtrend: below the average, negative 12-month return, 'bajista'", () => {
    const f = trendFacts(line(300, 200, 100), false);
    expect(Number(f["tend.dist_media_larga"])).toBeLessThan(0);
    expect(Number(f["tend.rend_12m"])).toBeLessThan(0);
    expect(String(f["tend.estado"])).toMatch(/^bajista/);
  });

  it("crypto uses the calendar-equivalent windows (290 days average, 365 days for 12 months)", () => {
    const f = trendFacts(line(400, 100, 200), true);
    expect(f["tend.ventana_media_dias"]).toBe(290);
    // 12-month return over 365 daily bars: close now / close 365 bars ago - 1
    const bars = line(400, 100, 200);
    const expected = bars[399]!.close / bars[399 - 365]!.close - 1;
    expect(Number(f["tend.rend_12m"])).toBeCloseTo(expected, 3);
  });

  it("mixed state when the price fell below its average but the year is still positive (the 'sube y luego cae' case)", () => {
    // rises 100 -> 300 over 250 bars, then drops to 220 over 50 bars
    const up = line(250, 100, 300);
    const down = line(51, 300, 220).slice(1).map((b, i) => ({ ...b, date: new Date(Date.parse(up[249]!.date) + (i + 1) * 86_400_000).toISOString().slice(0, 10) }));
    const f = trendFacts([...up, ...down], false);
    expect(Number(f["tend.rend_12m"])).toBeGreaterThan(0);
    expect(String(f["tend.estado"])).toMatch(/^mixta/);
  });

  it("describes where the long average is heading", () => {
    const f = trendFacts(line(300, 100, 200), false);
    expect(Number(f["tend.cambio_media_larga"])).toBeGreaterThan(0);
  });

  it("returns only the facts it can compute: too little history gives nothing, no invented values", () => {
    expect(trendFacts([], false)).toEqual({});
    expect(trendFacts(line(50, 100, 110), false)).toEqual({});
    const f = trendFacts(line(210, 100, 110), false); // enough for the average, not for 12 months
    expect(f["tend.rend_12m"]).toBeNull();
    expect(String(f["tend.estado"])).toMatch(/media/);
  });
});

describe("trendFacts: signals over 1, 3 and 12 months", () => {
  it("counts the positive signs of the 1, 3 and 12-month returns (the look-backs Hurst, Ooi and Pedersen combine)", () => {
    const f = trendFacts(line(300, 100, 200), false);
    expect(f["tend.senales_positivas"]).toBe("3 de 3 positivas: 1 mes positivo, 3 meses positivo, 12 meses positivo");
    const g = trendFacts(line(300, 200, 100), false);
    expect(g["tend.senales_positivas"]).toBe("0 de 3 positivas: 1 mes negativo, 3 meses negativo, 12 meses negativo");
  });
  it("only counts the horizons the history allows", () => {
    const f = trendFacts(line(210, 100, 110), false); // enough for 1 and 3 months, not for 12
    expect(f["tend.senales_positivas"]).toBe("2 de 2 positivas: 1 mes positivo, 3 meses positivo");
  });
  it("uses the crypto calendar windows (30 / 91 / 365 days)", () => {
    const bars = line(400, 200, 100); // falling every day
    expect(trendFacts(bars, true)["tend.senales_positivas"]).toBe("0 de 3 positivas: 1 mes negativo, 3 meses negativo, 12 meses negativo");
  });
});

describe("trendGlossaryFacts", () => {
  const g = trendGlossaryFacts();
  it("explains what the research found as historical averages, naming the authors and what each study measured", () => {
    const t = String(g["ref.tendencia"]);
    for (const name of ["Moskowitz, Ooi y Pedersen", "Hurst, Ooi y Pedersen", "Zhu y Zhou", "Neely"]) expect(t).toContain(name);
    expect(t).toContain("no garantías");
    expect(t).toContain("58 futuros");
    expect(t).toContain("no afirman que fuera operable");
  });
  it("gives the doubts about technical rules (data snooping, out-of-sample failure)", () => {
    const t = String(g["ref.tendencia_dudas"]);
    expect(t).toContain("Sullivan, Timmermann y White");
    expect(t).toContain("7.846");
    expect(t).toContain("1987-1996");
  });
  it("adds the crypto lines only for crypto: short horizons, weaker Ethereum effect, contrary preprint", () => {
    expect(g["ref.tendencia_cripto"]).toBeUndefined();
    const c = String(trendGlossaryFacts(true)["ref.tendencia_cripto"]);
    expect(c).toContain("de 1 a 4 semanas");
    expect(c).toContain("no es evidencia a 12 meses");
    expect(c).toContain("menos significativo que en Bitcoin");
    expect(c).toContain("Arefev");
    expect(c).toContain("sin revisión por pares");
  });
  it("says the engine score measures top risk, not trend", () => {
    expect(String(g["ref.motor_vs_tendencia"])).toContain("riesgo de techo");
  });
  it("carries the stop-loss and rebound cautions with their limits", () => {
    expect(String(g["ref.stops"])).toContain("Kaminski y Lo");
    expect(String(g["ref.stops"])).toContain("no ajusta por riesgo");
    expect(String(g["ref.rebotes"])).toContain("Daniel y Moskowitz");
    expect(String(g["ref.rebotes"])).toContain("14 de las 15 peores");
    expect(String(g["ref.rebotes"])).toContain("No es un estudio de un solo activo");
  });
});
