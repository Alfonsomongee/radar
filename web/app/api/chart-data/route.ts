import { type NextRequest, NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { parseChartQuery } from "@/lib/charts/providers";
import { ChartDataError, getChartPayload } from "@/lib/charts/stock-data";

// Candles of US stocks for the advanced chart (ADR-0018). Read-only: nothing is written to Supabase or anywhere else.
// Session and allow-listed email are verified HERE (401/403 JSON, no redirect): the proxy alone would leave an open
// relay to Alpaca/Yahoo with the project's keys. Crypto never goes through this route (browser -> Binance/Coinbase).
export const maxDuration = 30;

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });

export async function GET(request: NextRequest) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);
  const parsed = parseChartQuery(request.nextUrl.searchParams);
  if (!parsed.ok) return fail(400, parsed.error);
  try {
    const { payload, cached } = await getChartPayload({ ...parsed.query, tf: parsed.query.tf as "5m" | "15m" | "1h" | "4h" | "1d" });
    return NextResponse.json({ ok: true, cached, ...payload }, { headers });
  } catch (e) {
    if (e instanceof ChartDataError) return fail(e.status, e.message);
    return fail(502, "No se pudieron obtener las velas");
  }
}
