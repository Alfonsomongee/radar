import { num, pct } from "@/lib/format";
import type { FundamentalLine } from "@/lib/fundamentals";

const M = (x: number | null) => (x === null ? "—" : num(x / 1e6, 0));

const SOURCE: Record<string, string> = {
  pretax_plus_interest: "EBIT = BAI + intereses",
  revenue_minus_costs: "EBIT = ventas − costes",
  annual_carry: "último 10-K",
  assumed_zero: "deuda 0 supuesta",
  reported_zero: "deuda 0 publicada",
};

/** Fiscal years (oldest left) plus TTM, in millions of USD (ADR-0005 sources noted). */
export function FundamentalsTable({ data }: { data: FundamentalLine[] }) {
  if (data.length === 0) return <p className="text-muted-foreground text-sm">Sin fundamentales publicados todavía.</p>;
  const rows: [string, (l: FundamentalLine) => string][] = [
    ["Ventas", (l) => M(l.revenue)],
    ["EBIT", (l) => M(l.operatingIncome)],
    ["Margen EBIT", (l) => pct(l.operatingMargin)],
    ["Beneficio neto", (l) => M(l.netIncome)],
    ["Flujo de explotación", (l) => M(l.cfo)],
    ["Capex", (l) => M(l.capex)],
    ["FCF", (l) => M(l.fcf)],
    ["Margen FCF", (l) => pct(l.fcfMargin)],
    ["Deuda total", (l) => M(l.totalDebt)],
    ["Caja", (l) => M(l.cash)],
    ["Patrimonio", (l) => M(l.equity)],
    ["Acciones diluidas (M)", (l) => M(l.dilutedShares)],
  ];
  const notes = data.flatMap((l) => Object.entries(l.sources).map(([k, v]) => `${l.kind === "TTM" ? "TTM" : l.end.slice(0, 4)} ${k}: ${SOURCE[v] ?? v}`));
  return (
    <div className="flex flex-col gap-1">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Millones USD</th>
              {data.map((l) => (
                <th key={l.end + l.kind} className="px-2 py-1.5 text-right font-medium whitespace-nowrap">
                  {l.kind === "TTM" ? `TTM ${l.end.slice(0, 7)}` : `FY ${l.end.slice(0, 4)}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(([label, fn]) => (
              <tr key={label}>
                <td className="px-2 py-1 whitespace-nowrap">{label}</td>
                {data.map((l) => (
                  <td key={l.end + l.kind} className="px-2 py-1 text-right whitespace-nowrap">
                    {fn(l)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notes.length > 0 && <p className="text-muted-foreground text-xs">Procedencia (ADR-0005): {notes.join(" · ")}</p>}
    </div>
  );
}
