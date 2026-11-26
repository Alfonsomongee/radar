import { describe, expect, it } from "vitest";
import cm from "./fixtures/coinmetrics_2026-11-13.json";
import fng from "./fixtures/fear_greed_2026-11-13.json";
import { deriveOnChain, parseCoinMetrics, parseFearGreed } from "./external";
import { formatMetric, isStale, latestByMetric, metricFacts } from "./facts";
import { changePct, closeOnOrBefore, ratioSeries, riskMetrics } from "./risk";

// Expected values computed independently (Python statistics.mean) from the same recorded response.
describe("Coin Metrics (recorded 2026-11-13)", () => {
  const rows = parseCoinMetrics(cm);
  const get = (asset: string, metric: string) => deriveOnChain(rows, asset, asset).find((r) => r.metric === metric)?.value;

  it("parses one row per asset and day, ascending", () => {
    expect(rows.filter((r) => r.asset === "btc")).toHaveLength(95);
    expect(rows.at(-1)?.date).toBe("2026-11-12");
  });
  it("derives MVRV and the realized price", () => {
    expect(get("btc", "mvrv")).toBeCloseTo(1.3241, 4);
    expect(get("btc", "realized_price_usd")).toBeCloseTo(53832.93, 1);
    expect(get("eth", "mvrv")).toBeCloseTo(0.9398, 4);
    expect(get("eth", "realized_price_usd")).toBeCloseTo(2144.26, 1);
  });
  it("derives activity and exchange inflows against the 90-day average", () => {
    expect(get("btc", "active_addresses_7d")).toBeCloseTo(662728.43, 1);
    expect(get("btc", "active_addresses_vs_90d_pct")).toBeCloseTo(3.5261, 3);
    expect(get("eth", "exchange_inflow_vs_90d_pct")).toBeCloseTo(-9.4222, 3);
    expect(get("btc", "exchange_inflow_usd_7d")).toBeCloseTo(11629697894.77, 0);
  });
  it("derives the hash ribbon only for bitcoin", () => {
    expect(get("btc", "hash_ribbon")).toBeCloseTo(1.0258, 4);
    expect(deriveOnChain(rows, "eth", "eth").some((r) => r.metric === "hash_ribbon")).toBe(false);
  });
  it("needs 60 days for the 90-day comparisons and tolerates bad input", () => {
    const short = rows.filter((r) => r.asset === "btc").slice(-30);
    expect(deriveOnChain(short, "btc", "x").find((r) => r.metric === "active_addresses_vs_90d_pct")?.value).toBeNull();
    expect(parseCoinMetrics({ error: "x" })).toEqual([]);
    expect(deriveOnChain(rows, "sol", "sol")).toEqual([]);
  });
});

describe("Fear & Greed (recorded 2026-11-13)", () => {
  it("returns today's value, label and date", () => {
    const r = parseFearGreed(fng);
    expect(r).toMatchObject({ scope: "mercado", metric: "crypto_fear_greed", value: 20, text_value: "Extreme Fear", date: "2026-11-13" });
    expect(parseFearGreed({ data: [] })).toBeNull();
  });
});

describe("risk from our own prices", () => {
  // Hand-made series: 100 -> 120 -> 90 -> 108 over business days.
  const s = [
    { date: "2026-01-02", close: 100 },
    { date: "2026-01-05", close: 120 },
    { date: "2026-01-06", close: 90 },
    { date: "2026-01-07", close: 108 },
  ];
  it("max and current drawdown", () => {
    const r = riskMetrics(s, false);
    expect(r?.maxDrawdownPct).toBe(-25); // 120 -> 90
    expect(r?.maxDrawdownFrom).toBe("2026-01-05");
    expect(r?.maxDrawdownTo).toBe("2026-01-06");
    expect(r?.currentDrawdownPct).toBe(-10); // 108 vs 120
    expect(r?.volatilityPct).toBeNull(); // fewer than 20 returns
    expect(r?.return1yPct).toBeNull(); // no history a year back
  });

  it("annualised returns and volatility on a regular series", () => {
    // 6 years of business days growing 10 % a year exactly (geometric), no noise.
    const xs: { date: string; close: number }[] = [];
    const start = Date.parse("2020-11-13T00:00:00Z");
    for (let d = 0; d <= 6 * 365; d++) {
      const dt = new Date(start + d * 86_400_000);
      if ([0, 6].includes(dt.getUTCDay())) continue;
      xs.push({ date: dt.toISOString().slice(0, 10), close: 100 * 1.1 ** (d / 365.25) });
    }
    const r = riskMetrics(xs, false);
    expect(r?.return1yPct).toBeCloseTo(10, 0);
    expect(r?.return3yAnnPct).toBeCloseTo(10, 0);
    expect(r?.return5yAnnPct).toBeCloseTo(10, 0);
    expect(r?.maxDrawdownPct).toBe(0);
    expect(r?.volatilityPct).toBeLessThan(1); // almost constant growth
  });

  it("uses 365 periods for crypto", () => {
    const xs = Array.from({ length: 60 }, (_, i) => ({ date: new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10), close: i % 2 ? 101 : 100 }));
    const eq = riskMetrics(xs, false)?.volatilityPct ?? 0;
    const cr = riskMetrics(xs, true)?.volatilityPct ?? 0;
    expect(cr / eq).toBeCloseTo(Math.sqrt(365 / 252), 3);
  });

  it("ratio and change helpers", () => {
    const a = [{ date: "2026-01-01", close: 10 }, { date: "2026-04-01", close: 12 }];
    const b = [{ date: "2026-01-01", close: 100 }, { date: "2026-04-01", close: 100 }];
    const r = ratioSeries(a, b);
    expect(r.map((x) => x.close)).toEqual([0.1, 0.12]);
    expect(changePct(r, 90)).toBe(20);
    expect(closeOnOrBefore(r, "2025-12-01")).toBeNull();
  });
});

describe("facts for the model", () => {
  it("cites value, date, source and a glossary line; marks old data", () => {
    const rows = [
      { scope: "x", metric: "mvrv", date: "2026-11-01", value: 1.1, source: "S" },
      { scope: "x", metric: "mvrv", date: "2026-11-12", value: 1.32, source: "S" },
      { scope: "mercado", metric: "crypto_fear_greed", date: "2026-10-01", value: 20, text_value: "Extreme Fear", source: "alt" },
    ];
    expect(latestByMetric(rows)).toHaveLength(2);
    const f = metricFacts(rows, null, "2026-11-13");
    expect(f["met.mvrv"]).toBe("1,32 (dato del 2026-11-12; fuente: S)");
    expect(f["met.crypto_fear_greed"]).toContain("ANTIGUO");
    expect(f["ref.mvrv"]).toContain("valor realizado");
    expect(isStale("2026-11-12", "2026-11-13")).toBe(false);
  });
  it("formats by unit", () => {
    expect(formatMetric("realized_price_usd", 53832.93)).toBe("53.833 USD");
    expect(formatMetric("ocf_pct", 0.12)).toBe("0,12 %");
    expect(formatMetric("mvrv", null)).toBe("sin dato");
  });
});
