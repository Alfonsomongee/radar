"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { num, pctSigned, tone } from "@/lib/format";
import { filterUniverse, type SortKey, type UniverseFilter, type UniverseRow } from "@/lib/universe";
import { cn } from "@/lib/utils";

const TONE = { gain: "text-gain", loss: "text-loss", flat: "text-muted-foreground" } as const;
const ELIG: { key: NonNullable<UniverseFilter["eligible"]>; label: string }[] = [
  { key: "all", label: "Todas" },
  { key: "yes", label: "Elegibles" },
  { key: "watch", label: "En vigilancia" },
  { key: "no", label: "No elegibles" },
];

function Th({ k, f, onSort, children, className }: { k: SortKey; f: UniverseFilter; onSort: (k: SortKey) => void; children: React.ReactNode; className?: string }) {
  const dir = f.dir ?? (k === "symbol" ? "asc" : "desc");
  const on = f.sort === k;
  return (
    <th className={cn("px-3 py-2 font-normal whitespace-nowrap", className)} aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => onSort(k)} className={cn("hover:text-foreground", on && "text-foreground")}>
        {children}
        {on ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
}

/** The 503 stocks with search, sector and eligibility filters and sortable ranks (all in the browser). */
export function UniverseTable({ rows, sectors }: { rows: UniverseRow[]; sectors: string[] }) {
  const [f, setF] = useState<UniverseFilter>({ eligible: "yes", sort: "conv_rank" });
  const shown = useMemo(() => filterUniverse(rows, f), [rows, f]);
  const sortBy = (k: SortKey) => setF((x) => ({ ...x, sort: k, dir: x.sort === k ? (x.dir === "asc" ? "desc" : "asc") : k === "symbol" ? "asc" : "desc" }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <input value={f.q ?? ""} onChange={(e) => setF((x) => ({ ...x, q: e.target.value }))} placeholder="Buscar por ticker o nombre" aria-label="Buscar" className="border-input focus-visible:border-ring h-9 w-56 rounded-full border bg-transparent px-4 text-sm" />
        <select value={f.sector ?? ""} onChange={(e) => setF((x) => ({ ...x, sector: e.target.value || undefined }))} aria-label="Sector" className="border-input h-9 rounded-full border bg-transparent px-3 text-sm">
          <option value="">Todos los sectores</option>
          {sectors.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <div role="radiogroup" aria-label="Elegibilidad" className="flex gap-1 text-[13px]">
          {ELIG.map((e) => (
            <button key={e.key} type="button" role="radio" aria-checked={(f.eligible ?? "all") === e.key} onClick={() => setF((x) => ({ ...x, eligible: e.key }))} className={cn("rounded-full px-3 py-1.5 transition-colors", (f.eligible ?? "all") === e.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
              {e.label}
            </button>
          ))}
        </div>
        <span className="text-muted-foreground ml-auto text-sm tabular-nums">{shown.length} valores</span>
      </div>
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-muted-foreground text-left text-xs">
            <tr className="border-b">
              <Th f={f} onSort={sortBy} k="symbol" className="pl-0">Valor</Th>
              <th className="hidden px-3 py-2 font-normal md:table-cell">Sector</th>
              <Th f={f} onSort={sortBy} k="conv_rank">ConvRank</Th>
              <Th f={f} onSort={sortBy} k="fund_rank">FundRank</Th>
              <Th f={f} onSort={sortBy} k="mom_rank">MomRank</Th>
              <Th f={f} onSort={sortBy} k="ret1w">1 semana</Th>
              <th className="px-3 py-2 font-normal">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.slice(0, 300).map((r) => (
              <tr key={r.symbol} className="hover:bg-accent/40">
                <td className="py-2.5 pr-3">
                  <Link href={`/ticker/${encodeURIComponent(r.symbol)}`} className="font-medium underline-offset-4 hover:underline">
                    {r.symbol}
                  </Link>
                  <span className="text-muted-foreground block max-w-[16rem] truncate text-xs">{r.name}</span>
                </td>
                <td className="text-muted-foreground hidden px-3 py-2.5 md:table-cell">{r.sector}</td>
                <td className="px-3 py-2.5">{num(r.conv_rank, 0)}</td>
                <td className="px-3 py-2.5">{num(r.fund_rank, 0)}</td>
                <td className="px-3 py-2.5">{num(r.mom_rank, 0)}</td>
                <td className={cn("px-3 py-2.5", TONE[tone(r.ret1w)])}>{pctSigned(r.ret1w)}</td>
                <td className="px-3 py-2.5 text-xs whitespace-nowrap">{r.watch ? <span>Vigilancia{r.missing.length ? ` · falta ${r.missing.join(", ")}` : ""}</span> : r.eligible ? <span className="text-muted-foreground">Elegible</span> : <span className="text-muted-foreground">No elegible</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length > 300 && <p className="text-muted-foreground py-3 text-xs">Se muestran 300 de {shown.length}: afina con los filtros.</p>}
      </div>
    </div>
  );
}
