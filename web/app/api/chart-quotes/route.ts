import { type NextRequest, NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/charts/api-auth";
import { getQuotes } from "@/lib/charts/quotes-data";
import { parseQuoteSymbols } from "@/lib/charts/quotes";
import { ChartDataError } from "@/lib/charts/stock-data";

// Last price and change of the watchlist stocks / ETFs (ADR-0018 §C3). Read-only: nothing is written to Supabase or anywhere else. Same guard as /api/chart-data:
// session and allow-listed email verified here (401/403 JSON), symbols validated against an allow-list pattern, never forwarded raw. Crypto goes browser -> Binance.
export const maxDuration = 30;

const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });

export async function GET(request: NextRequest) {
  const access = await authorizeRequest();
  if (!access.ok) return fail(access.status, access.error);
  const parsed = parseQuoteSymbols(request.nextUrl.searchParams);
  if (!parsed.ok) return fail(400, parsed.error);
  try {
    const { payload, cached } = await getQuotes(parsed.symbols);
    return NextResponse.json({ ok: true, cached, ...payload }, { headers });
  } catch (e) {
    if (e instanceof ChartDataError) return fail(e.status, e.message);
    return fail(502, "No se pudieron obtener las cotizaciones");
  }
}
