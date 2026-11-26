import { describe, expect, it } from "vitest";
import { type Facts, fundamentalFacts, parseReport, ReportError, technicalFacts, userMessage } from "./integral";
import type { Bar } from "@/lib/data";
import type { FundamentalLine } from "@/lib/fundamentals";

function bars(n: number, f: (i: number) => number): Bar[] {
  const start = Date.parse("2024-01-01T00:00:00Z");
  return Array.from({ length: n }, (_, i) => {
    const c = f(i);
    return { date: new Date(start + i * 86_400_000).toISOString().slice(0, 10), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 + i };
  });
}

describe("technicalFacts", () => {
  it("derives returns, distance to SMAs and 52w range from the bars", () => {
    const f = technicalFacts(bars(300, (i) => 100 + i)); // steadily rising: close 399
    expect(f["tec.close"]).toBe(399);
    expect(f["tec.ret_1m"]).toBeCloseTo(399 / 378 - 1, 3);
    expect(f["tec.sma50"]).toBeCloseTo(374.5, 1); // mean of 350..399
    expect(f["tec.dist_sma200"]).toBeGreaterThan(0);
    expect(f["tec.high_52w"]).toBeCloseTo(399 * 1.01, 1);
    expect(f["tec.rsi_day"]).toBe(100);
    expect(f["tec.bars_available"]).toBe(300);
  });

  it("leaves what it cannot compute as null instead of inventing it", () => {
    const f = technicalFacts(bars(30, () => 50));
    expect(f["tec.sma200"]).toBeNull();
    expect(f["tec.ret_12m"]).toBeNull();
    expect(technicalFacts([])).toEqual({});
  });
});

describe("fundamentalFacts", () => {
  const line = (year: string, kind: "FY" | "TTM", revenue: number, over: Partial<FundamentalLine> = {}): FundamentalLine => ({
    end: `${year}-12-31`, kind, revenue, operatingIncome: revenue * 0.3, operatingMargin: 0.3, netIncome: revenue * 0.2, cfo: 50, capex: 10, fcf: 40, fcfMargin: 40 / revenue,
    totalDebt: 100, cash: 30, equity: 500, dilutedShares: 1000, sources: {}, ...over,
  });
  it("gives per-year facts, growth and net debt, plus TTM", () => {
    const f = fundamentalFacts([line("2023", "FY", 100), line("2024", "FY", 120, { dilutedShares: 990 }), line("2025", "TTM", 130)]);
    expect(f["fun.FY2024.revenue_growth_yoy"]).toBeCloseTo(0.2);
    expect(f["fun.FY2024.net_debt"]).toBe(70);
    expect(f["fun.FY2024.share_count_change"]).toBeCloseTo(-0.01);
    expect(f["fun.TTM.revenue_growth_yoy"]).toBeCloseTo(130 / 120 - 1, 3);
    expect(f["fun.FY2023.revenue_growth_yoy"]).toBeUndefined(); // no prior year
  });
});

describe("userMessage", () => {
  it("lists facts with their ids and names the null ones separately", () => {
    const m = userMessage("AAPL", "Apple", { "tec.close": 10.5, "tec.sma200": null, "rad.eligible": true, "news.1": "2026-11-01 X: titular" });
    expect(m).toContain("tec.close: 10.5");
    expect(m).toContain("rad.eligible: true");
    expect(m).toContain("news.1: 2026-11-01 X: titular");
    expect(m).not.toContain("tec.sma200: ");
    expect(m).toContain("Facts with no data (null): tec.sma200");
  });
});

describe("parseReport", () => {
  const facts: Facts = { "tec.close": 1, "fun.TTM.fcf_margin": 0.2, "rad.conv_rank": 90 };
  const ids = new Set(Object.keys(facts));
  const ev = (source: string) => [{ point: "p", source }];
  const good = {
    summary: "Resumen breve.",
    technical: { reading: "t", evidence: ev("tec.close") },
    fundamental: { reading: "f", evidence: ev("fun.TTM.fcf_margin") },
    radar: { reading: "r", evidence: ev("rad.conv_rank") },
    coherence: { aligned: true, comment: "c" },
    strengths: ev("tec.close"),
    risks: ev("fun.TTM.fcf_margin"),
    watch: ["w"],
    data_gaps: [],
    confidence: "medium",
  };

  it("accepts a valid answer, also wrapped in a code fence", () => {
    expect(parseReport(JSON.stringify(good), ids).confidence).toBe("medium");
    expect(parseReport("```json\n" + JSON.stringify(good) + "\n```", ids).summary).toBe("Resumen breve.");
  });

  it("rejects a source id that was not given", () => {
    const bad = { ...good, risks: ev("fun.TTM.invented") };
    expect(() => parseReport(JSON.stringify(bad), ids)).toThrow(/no es un id de hecho entregado/);
  });

  it("rejects malformed answers", () => {
    expect(() => parseReport("not json", ids)).toThrow(ReportError);
    expect(() => parseReport(JSON.stringify({ ...good, confidence: "certain" }), ids)).toThrow(/confidence/);
    expect(() => parseReport(JSON.stringify({ ...good, coherence: { aligned: "yes", comment: "c" } }), ids)).toThrow(/aligned/);
    expect(() => parseReport(JSON.stringify({ ...good, technical: { reading: "t", evidence: [] } }), ids)).toThrow(/lista no vacía/);
    expect(() => parseReport(JSON.stringify({ ...good, summary: "palabra ".repeat(200) }), ids)).toThrow(/150 palabras/);
  });
});

describe("SEC 8-K events as facts", () => {
  it("lists the latest material filings with their date", async () => {
    const { eventFacts } = await import("./integral");
    const f = eventFacts({ nextEarnings: undefined, clusters: [], news: [], edgar: null, secEvents: [{ date: "2026-11-12", title: "Hecho relevante: cambio de consejeros o directivos" }] });
    expect(f["sec.8k.1"]).toBe("2026-11-12: Hecho relevante: cambio de consejeros o directivos");
    expect("sec.8k.2" in f).toBe(false);
  });
});
