import * as wealth from "@/lib/wealth/data";
import { fiscalYearsFor, taxCsv, taxReport } from "@/lib/wealth/tax-es";

// CSV of one fiscal year (?ano=2025). Auth is enforced by the wealth reads (requireUser), the same as the page.
export async function GET(req: Request) {
  const y = Number(new URL(req.url).searchParams.get("ano"));
  const [accounts, instruments, txs, links] = await Promise.all([wealth.accounts(), wealth.instruments(), wealth.transactions(), wealth.transferLinks()]);
  if (!fiscalYearsFor(txs).includes(y)) return new Response("Ejercicio no válido", { status: 400 });
  const [report] = taxReport({ txs, instruments, accounts, links, years: [y] });
  if (!report) return new Response("Sin datos", { status: 404 });
  return new Response(taxCsv(report), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="patrimonio-fiscal-${y}.csv"`, "cache-control": "no-store" },
  });
}
