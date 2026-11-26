import { describe, expect, it, vi } from "vitest";
import { resolveDailySeries, storedToBars } from "./daily-series";
import { fx, ts } from "./fixture.test-util";
import { parseAlpacaBars } from "./parsers";
import type { Bar } from "./types";

const d = (date: string, c: number): Bar => ({ t: ts(`${date}T00:00:00Z`), o: c, h: c, l: c, c, v: 1 });
const stored = [d("2026-11-17", 351.91), d("2026-11-18", 352.45), d("2026-11-19", 349.21), d("2026-11-20", 342.56)];
const alpacaTail = [d("2026-11-19", 349.2), d("2026-11-20", 342.56), d("2026-11-23", 350), d("2026-11-24", 354.07), d("2026-11-25", 346.6)];

describe("resolveDailySeries", () => {
  it("1D with stored history: stored wins, Alpaca completes the tail, badge says Supabase + Alpaca", async () => {
    const fetchAlpaca = vi.fn(async () => alpacaTail);
    const r = await resolveDailySeries({ stored, mode: "tail", fetchAlpaca });
    expect(r.origin).toBe("supabase+alpaca");
    expect(r.label).toBe("Supabase + Alpaca");
    expect(r.bars.map((b) => b.c)).toEqual([351.91, 352.45, 349.21, 342.56, 350, 354.07, 346.6]);
    expect(r.note).toBeNull();
    expect(fetchAlpaca).toHaveBeenCalledOnce();
    expect(fetchAlpaca).toHaveBeenCalledWith("2026-11-13"); // one week before the last stored day
  });

  it("FALLBACK: overlap differing by more than 1 % -> complete Alpaca series, reflected in the badge and a note", async () => {
    const splitSeries = parseAlpacaBars(fx("alpaca_nvda_1day_split.json"), "NVDA", "daily");
    const rawSeries = parseAlpacaBars(fx("alpaca_nvda_1day_raw.json"), "NVDA", "daily"); // what an un-split stored history looks like
    const calls: string[] = [];
    const fetchAlpaca = async (since: string) => {
      calls.push(since);
      return splitSeries;
    };
    const r = await resolveDailySeries({ stored: rawSeries, mode: "tail", fetchAlpaca });
    expect(r.origin).toBe("alpaca-fallback");
    expect(r.label).toBe("Alpaca SIP (histórico completo)");
    expect(r.bars).toBe(splitSeries);
    expect(r.bars.some((b) => b.c > 1000)).toBe(false); // no un-adjusted pre-split prices leak through
    expect(calls).toEqual(["2024-06-06", "2016-01-01"]); // tail probe first, then the full history
    expect(r.note).toContain("posible split");
    expect(r.note).toMatch(/\d+,\d %/);
    expect(r.coherence?.ok).toBe(false);
  });

  it("a 0.5 % disagreement is tolerated (no fallback)", async () => {
    const r = await resolveDailySeries({ stored: [d("2026-11-20", 100)], mode: "tail", fetchAlpaca: async () => [d("2026-11-20", 100.5), d("2026-11-23", 101)] });
    expect(r.origin).toBe("supabase+alpaca");
  });

  it("ETFs outside prices_daily (SMH, QQQ) use the full Alpaca series", async () => {
    const fetchAlpaca = vi.fn(async () => alpacaTail);
    const r = await resolveDailySeries({ stored: [], mode: "tail", fetchAlpaca });
    expect(r).toMatchObject({ origin: "alpaca", label: "Alpaca SIP · −15 min", note: null });
    expect(fetchAlpaca).toHaveBeenCalledWith("2016-01-01");
  });

  it("1W/1M/3M ask for the full Alpaca history even when stored history exists", async () => {
    const fetchAlpaca = vi.fn(async () => alpacaTail);
    const r = await resolveDailySeries({ stored, mode: "full", fetchAlpaca });
    expect(r.origin).toBe("alpaca");
    expect(r.bars).toBe(alpacaTail);
    expect(fetchAlpaca).toHaveBeenCalledTimes(1);
    expect(fetchAlpaca).toHaveBeenCalledWith("2016-01-01");
  });

  it("Alpaca down with stored history: serves it labelled stale, never silently", async () => {
    const r = await resolveDailySeries({ stored, mode: "tail", fetchAlpaca: async () => Promise.reject(new Error("HTTP 503")) });
    expect(r.origin).toBe("supabase-stale");
    expect(r.label).toBe("Supabase (Alpaca no disponible)");
    expect(r.bars).toBe(stored);
    expect(r.note).toContain("2026-11-20");
  });

  it("Alpaca down and nothing stored: the error surfaces", async () => {
    await expect(resolveDailySeries({ stored: [], mode: "tail", fetchAlpaca: async () => Promise.reject(new Error("HTTP 503")) })).rejects.toThrow("HTTP 503");
  });

  it("an empty Alpaca answer counts as a failure, not as an empty chart", async () => {
    const r = await resolveDailySeries({ stored, mode: "full", fetchAlpaca: async () => [] });
    expect(r.origin).toBe("supabase-stale");
  });
});

describe("storedToBars", () => {
  it("maps prices_daily rows to UTC-midnight bars", () => {
    expect(storedToBars([{ date: "2024-06-04", open: 1, high: 3, low: 1, close: 2, volume: 9 }])).toEqual([{ t: ts("2024-06-04T00:00:00Z"), o: 1, h: 3, l: 1, c: 2, v: 9 }]);
  });
});
