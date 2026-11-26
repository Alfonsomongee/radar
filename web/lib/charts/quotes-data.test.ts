import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fx } from "./fixture.test-util";

vi.mock("server-only", () => ({}));
import { getQuotes } from "./quotes-data";

const okResponse = (body: unknown) => ({ status: 200, json: async () => body }) as Response;

beforeEach(() => {
  process.env.ALPACA_API_KEY_ID = "id-test";
  process.env.ALPACA_API_SECRET_KEY = "secret-test";
});
afterEach(() => {
  delete process.env.ALPACA_API_KEY_ID;
  delete process.env.ALPACA_API_SECRET_KEY;
});

describe("getQuotes", () => {
  it("makes ONE request for all symbols, sends the keys as headers (never in the URL) and caches the answer", async () => {
    const f = vi.fn().mockResolvedValue(okResponse(fx("alpaca_multi_1day.json")));
    const a = await getQuotes(["NVDA", "SLV", "QQ1"], f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("symbols=NVDA%2CSLV%2CQQ1");
    expect(url).not.toContain("secret-test");
    expect((init.headers as Record<string, string>)["APCA-API-SECRET-KEY"]).toBe("secret-test");
    expect(a.cached).toBe(false);
    expect(a.payload.quotes.map((q) => q.symbol)).toEqual(["NVDA", "SLV"]);
    expect(a.payload.missing).toEqual(["QQ1"]);
    const b = await getQuotes(["QQ1", "SLV", "NVDA"], f as unknown as typeof fetch); // same set in another order: cache hit
    expect(b.cached).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("reports a missing key (503) and a provider failure (502) with Spanish messages, without leaking anything", async () => {
    delete process.env.ALPACA_API_KEY_ID;
    await expect(getQuotes(["AAA1"], vi.fn() as unknown as typeof fetch)).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/ALPACA/) });
    process.env.ALPACA_API_KEY_ID = "id-test";
    const f = vi.fn().mockResolvedValue({ status: 429, json: async () => ({}) } as Response);
    await expect(getQuotes(["BBB1"], f as unknown as typeof fetch)).rejects.toMatchObject({ status: 502, message: "Alpaca respondió HTTP 429" });
  });
});
