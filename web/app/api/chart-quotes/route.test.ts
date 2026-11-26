import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const authorizeRequest = vi.fn();
const getQuotes = vi.fn();
vi.mock("@/lib/charts/api-auth", () => ({ authorizeRequest: () => authorizeRequest() }));
vi.mock("@/lib/charts/quotes-data", () => ({ getQuotes: (...a: unknown[]) => getQuotes(...a) }));
vi.mock("@/lib/charts/stock-data", async () => {
  class ChartDataError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return { ChartDataError };
});

import { ChartDataError } from "@/lib/charts/stock-data";
import { GET } from "./route";

const req = (qs: string) => new NextRequest(`http://localhost/api/chart-quotes?${qs}`);
const payload = { quotes: [{ symbol: "AAPL", last: 1, base: 1, chg: 0, chgPct: 0, asOf: 1, source: "alpaca", basis: "1d" }], missing: [], fetchedAt: "2026-11-26T10:00:00.000Z", delayMinutes: 15 };

beforeEach(() => {
  authorizeRequest.mockReset();
  getQuotes.mockReset();
});

describe("GET /api/chart-quotes", () => {
  it("answers 401 JSON (no redirect, no provider call) without a session", async () => {
    authorizeRequest.mockResolvedValue({ ok: false, status: 401, error: "No autenticado" });
    const r = await GET(req("symbols=AAPL"));
    expect(r.status).toBe(401);
    expect(r.headers.get("location")).toBeNull();
    expect(getQuotes).not.toHaveBeenCalled();
  });
  it("answers 403 outside the allow-list", async () => {
    authorizeRequest.mockResolvedValue({ ok: false, status: 403, error: "Usuario no autorizado" });
    expect((await GET(req("symbols=AAPL"))).status).toBe(403);
    expect(getQuotes).not.toHaveBeenCalled();
  });
  it("validates before touching the provider: missing, malformed and crypto symbols are 400", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    for (const qs of ["", "symbols=", "symbols=AAPL,../x", "symbols=BTCUSDT"]) expect((await GET(req(qs))).status, qs).toBe(400);
    expect(getQuotes).not.toHaveBeenCalled();
  });
  it("returns the quotes, never cacheable by the browser", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    getQuotes.mockResolvedValue({ payload, cached: false });
    const r = await GET(req("symbols=aapl,brk-b"));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(getQuotes).toHaveBeenCalledWith(["AAPL", "BRK.B"]);
    expect(await r.json()).toMatchObject({ ok: true, cached: false, quotes: payload.quotes });
  });
  it("maps provider errors to their status and hides everything else behind a 502", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    getQuotes.mockRejectedValueOnce(new ChartDataError("Faltan claves", 503));
    expect((await GET(req("symbols=AAPL"))).status).toBe(503);
    getQuotes.mockRejectedValueOnce(new Error("secret url https://data.alpaca.markets?key=abc"));
    const r = await GET(req("symbols=AAPL"));
    expect(r.status).toBe(502);
    expect(JSON.stringify(await r.json())).not.toMatch(/alpaca|abc/i);
  });
});
