import { describe, expect, it, vi } from "vitest";
import { decideAccess } from "./access";
import { createTtlCache } from "./cache";
import { parseChartConfig } from "./config";

describe("chart config (optional variables)", () => {
  it("defaults to Alpaca with a 120 s TTL", () => {
    expect(parseChartConfig({})).toEqual({ source: "alpaca", ttlSeconds: 120 });
  });
  it("accepts yahoo case-insensitively and ignores unknown sources", () => {
    expect(parseChartConfig({ CHART_INTRADAY_SOURCE: " Yahoo " }).source).toBe("yahoo");
    expect(parseChartConfig({ CHART_INTRADAY_SOURCE: "polygon" }).source).toBe("alpaca");
  });
  it("clamps the TTL to 60-300 s and survives garbage", () => {
    expect(parseChartConfig({ CHART_CACHE_TTL_SECONDS: "5" }).ttlSeconds).toBe(60);
    expect(parseChartConfig({ CHART_CACHE_TTL_SECONDS: "9999" }).ttlSeconds).toBe(300);
    expect(parseChartConfig({ CHART_CACHE_TTL_SECONDS: "abc" }).ttlSeconds).toBe(120);
    expect(parseChartConfig({ CHART_CACHE_TTL_SECONDS: "-3" }).ttlSeconds).toBe(120);
  });
});

describe("TTL cache", () => {
  it("serves from cache inside the TTL and reloads after it", async () => {
    let t = 0;
    const c = createTtlCache<number>(1000, () => t);
    const load = vi.fn(async () => 7);
    expect(await c.get("k", load)).toEqual({ value: 7, hit: false });
    t = 999;
    expect(await c.get("k", load)).toEqual({ value: 7, hit: true });
    t = 1000;
    expect((await c.get("k", load)).hit).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("de-duplicates concurrent loads of the same key", async () => {
    const c = createTtlCache<string>(1000);
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return "x";
    };
    const [a, b] = await Promise.all([c.get("k", load), c.get("k", load)]);
    expect([a.value, b.value]).toEqual(["x", "x"]);
    expect(calls).toBe(1);
  });

  it("does not cache failures and keeps keys separate", async () => {
    const c = createTtlCache<number>(1000);
    await expect(c.get("a", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect((await c.get("a", async () => 1)).value).toBe(1);
    expect((await c.get("b", async () => 2)).value).toBe(2);
  });
});

describe("route access decision", () => {
  const allowed = "Me@Example.com";
  it("401 without a verified session", () => {
    expect(decideAccess(null, allowed)).toMatchObject({ ok: false, status: 401 });
    expect(decideAccess(undefined, allowed)).toMatchObject({ ok: false, status: 401 });
    expect(decideAccess({ email: "me@example.com" }, allowed)).toMatchObject({ ok: false, status: 401 });
    expect(decideAccess({ sub: "", email: "me@example.com" }, allowed)).toMatchObject({ ok: false, status: 401 });
  });
  it("403 for any other email, including a missing one", () => {
    expect(decideAccess({ sub: "u", email: "other@example.com" }, allowed)).toMatchObject({ ok: false, status: 403 });
    expect(decideAccess({ sub: "u" }, allowed)).toMatchObject({ ok: false, status: 403 });
    expect(decideAccess({ sub: "u", email: "" }, "")).toMatchObject({ ok: false, status: 403 });
  });
  it("accepts the allow-listed email regardless of case and spaces", () => {
    expect(decideAccess({ sub: "u", email: " me@example.COM " }, allowed)).toEqual({ ok: true });
  });
});
