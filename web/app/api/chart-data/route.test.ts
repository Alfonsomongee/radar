import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const authorizeRequest = vi.fn();
const getChartPayload = vi.fn();
vi.mock("@/lib/charts/api-auth", () => ({ authorizeRequest: () => authorizeRequest() }));
vi.mock("@/lib/charts/stock-data", async () => {
  class ChartDataError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return { ChartDataError, getChartPayload: (...a: unknown[]) => getChartPayload(...a) };
});

import { GET } from "./route";

const req = (qs: string) => new NextRequest(`http://localhost/api/chart-data?${qs}`);
const payload = { symbol: "AAPL", tf: "5m", ext: false, source: "alpaca", delayMinutes: 15, label: "Alpaca SIP · −15 min", fetchedAt: "2026-11-25T15:40:00.000Z", bars: [{ t: 1, o: 1, h: 2, l: 1, c: 2, v: 3 }] };

beforeEach(() => {
  authorizeRequest.mockReset();
  getChartPayload.mockReset();
});

describe("GET /api/chart-data", () => {
  it("answers 401 JSON (no redirect, no provider call) without a session", async () => {
    authorizeRequest.mockResolvedValue({ ok: false, status: 401, error: "No autenticado" });
    const r = await GET(req("symbol=AAPL&tf=5m"));
    expect(r.status).toBe(401);
    expect(r.headers.get("location")).toBeNull();
    expect(await r.json()).toEqual({ ok: false, error: "No autenticado" });
    expect(getChartPayload).not.toHaveBeenCalled();
  });

  it("answers 403 for a signed-in user outside the allow-list", async () => {
    authorizeRequest.mockResolvedValue({ ok: false, status: 403, error: "Usuario no autorizado" });
    const r = await GET(req("symbol=AAPL&tf=5m"));
    expect(r.status).toBe(403);
    expect(getChartPayload).not.toHaveBeenCalled();
  });

  it("validates before touching any provider: crypto and bad input are 400", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    expect((await GET(req("symbol=BTCUSDT&tf=4h"))).status).toBe(400);
    expect((await GET(req("symbol=AAPL&tf=1w"))).status).toBe(400);
    expect((await GET(req("tf=5m"))).status).toBe(400);
    expect(getChartPayload).not.toHaveBeenCalled();
  });

  it("returns the candles, never cacheable by shared caches", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    getChartPayload.mockResolvedValue({ payload, cached: true });
    const r = await GET(req("symbol=aapl&tf=5m&ext=1"));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(await r.json()).toMatchObject({ ok: true, cached: true, symbol: "AAPL", label: "Alpaca SIP · −15 min", bars: [{ t: 1 }] });
    expect(getChartPayload).toHaveBeenCalledWith({ symbol: "AAPL", tf: "5m", ext: true, since: "2016-01-01" });
  });

  it("maps provider failures to their status and unknown errors to 502 without details", async () => {
    authorizeRequest.mockResolvedValue({ ok: true });
    const { ChartDataError } = await import("@/lib/charts/stock-data");
    getChartPayload.mockRejectedValueOnce(new ChartDataError("Faltan claves", 503));
    expect((await GET(req("symbol=AAPL&tf=5m"))).status).toBe(503);
    getChartPayload.mockRejectedValueOnce(new Error("secret internals https://x?key=abc"));
    const r = await GET(req("symbol=AAPL&tf=5m"));
    expect(r.status).toBe(502);
    expect(JSON.stringify(await r.json())).not.toContain("secret internals");
  });
});
