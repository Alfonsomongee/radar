import { describe, expect, it } from "vitest";
import { expectedSession, healthChecks, type HealthInput, weekdaysBetween, worstStatus } from "./health";

const base: HealthInput = {
  now: new Date("2026-11-13T15:00:00Z"), // Friday
  runs: [{ kind: "weekly", as_of: "2026-11-11", status: "ok", started_at: "2026-11-12T17:14:30Z" }],
  lastMarketDate: "2026-11-12",
  liveSignals: 0,
  wealthPrices: [
    { name: "World", kind: "fondo", lastDate: "2026-11-11" },
    { name: "Bitcoin", kind: "cripto", lastDate: "2026-11-13" },
  ],
  lastAnalysisAt: "2026-11-13T12:16:06Z",
  llm: { spentUsd: 0.1, budgetUsd: 10, configured: true },
};
const by = (cs: ReturnType<typeof healthChecks>, id: string) => cs.find((c) => c.id === id);

describe("calendar helpers", () => {
  it("counts weekdays after `from` up to `to`", () => {
    expect(weekdaysBetween("2026-11-06", "2026-11-09")).toBe(1); // Fri -> Mon
    expect(weekdaysBetween("2026-11-12", "2026-11-12")).toBe(0);
  });
  it("expects the previous weekday's session", () => {
    expect(expectedSession(new Date("2026-11-13T10:00:00Z"))).toBe("2026-11-12");
    expect(expectedSession(new Date("2026-11-16T10:00:00Z"))).toBe("2026-11-13"); // Monday -> Friday
    expect(expectedSession(new Date("2026-11-15T10:00:00Z"))).toBe("2026-11-13"); // Sunday -> Friday
  });
});

describe("healthChecks", () => {
  it("is all green with fresh data", () => {
    const cs = healthChecks(base);
    expect(worstStatus(cs)).toBe("ok");
    expect(by(cs, "daily")?.status).toBe("info"); // no live signals: daily not needed
  });

  it("flags a missing or old weekly run with the action to take", () => {
    expect(by(healthChecks({ ...base, runs: [] }), "weekly")?.status).toBe("error");
    const old = healthChecks({ ...base, now: new Date("2026-11-21T12:00:00Z") });
    expect(by(old, "weekly")?.status).toBe("aviso");
    expect(by(old, "weekly")?.action).toContain("Radar-semanal.cmd");
    expect(by(healthChecks({ ...base, now: new Date("2026-11-27T12:00:00Z") }), "weekly")?.status).toBe("error");
  });

  it("requires the daily run only with live signals", () => {
    const cs = healthChecks({ ...base, liveSignals: 2 });
    expect(by(cs, "daily")?.status).toBe("error");
    const ok = healthChecks({ ...base, liveSignals: 2, runs: [...base.runs, { kind: "daily", as_of: "2026-11-12", status: "ok", started_at: "2026-11-13T06:00:00Z" }] });
    expect(by(ok, "daily")?.status).toBe("ok");
  });

  it("gives funds more slack than crypto or shares", () => {
    const cs = healthChecks({ ...base, wealthPrices: [{ name: "World", kind: "fondo", lastDate: "2026-11-09" }, { name: "Bitcoin", kind: "cripto", lastDate: "2026-11-09" }] });
    const c = by(cs, "wealth-prices");
    expect(c?.status).toBe("aviso");
    expect(c?.detail).toContain("Bitcoin");
    expect(c?.detail).not.toContain("World");
  });

  it("warns at 80 % of the LLM budget and errors when it is spent", () => {
    expect(by(healthChecks({ ...base, llm: { spentUsd: 8.5, budgetUsd: 10, configured: true } }), "llm")?.status).toBe("aviso");
    expect(by(healthChecks({ ...base, llm: { spentUsd: 10, budgetUsd: 10, configured: true } }), "llm")?.status).toBe("error");
    expect(by(healthChecks({ ...base, llm: { spentUsd: 0, budgetUsd: 0, configured: false } }), "llm")?.status).toBe("aviso");
  });

  it("flags stale market prices", () => {
    expect(by(healthChecks({ ...base, lastMarketDate: "2026-11-06" }), "market")?.status).toBe("aviso");
    expect(by(healthChecks({ ...base, lastMarketDate: "2026-10-30" }), "market")?.status).toBe("error");
  });
});
