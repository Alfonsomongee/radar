"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { carryState, type ChartState } from "@/lib/charts/chart-state";
import type { WatchItem } from "@/lib/charts/categories";
import { macroSpec, searchMacro } from "@/lib/charts/macro";
import { FIXED_WATCHLIST, normalizeSymbol } from "@/lib/charts/symbols";

type Item = WatchItem;

/** Quick list of the picker: the fixed ETFs and BTC / ETH plus the macro series people open most (volatility, gold, 10-year yield, dollar). */
const QUICK = [...FIXED_WATCHLIST, "VIX", "XAU", "US10Y", "DXY"];

/** Symbol button of the top bar: opens a panel with a free search over the index members (or any valid ticker, typed and confirmed with Enter) and the fixed quick list. */
export function SymbolPicker({ current, state, items }: { current: string; state: ChartState; items: Item[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const go = (symbol: string) => {
    const qs = carryState(state, current, symbol);
    setQ("");
    setOpen(false);
    if (symbol !== current) router.push(`/graficos/${encodeURIComponent(symbol)}${qs ? `?${qs}` : ""}`);
  };
  const matches = useMemo(() => {
    const n = q.trim().toUpperCase();
    if (!n) return [];
    const starts = items.filter((i) => i.symbol.startsWith(n));
    const names = items.filter((i) => !i.symbol.startsWith(n) && i.name.toUpperCase().includes(n));
    return [...starts, ...names, ...searchMacro(q).filter((m) => !starts.some((x) => x.symbol === m.symbol))].slice(0, 8);
  }, [q, items]);
  const typed = normalizeSymbol(q);
  const nameOf = (s: string) => macroSpec(s)?.name ?? items.find((i) => i.symbol === s)?.name;

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Cambiar de valor: buscar por ticker o empresa" className="hover:bg-muted inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-sm font-semibold">
        <span aria-hidden className="text-muted-foreground font-normal">
          ⌕
        </span>
        {current}
        <span aria-hidden className="text-muted-foreground text-[10px]">
          ▾
        </span>
      </button>
      {open && (
        <div className="bg-background absolute top-full left-0 z-40 mt-1 w-80 rounded-md border p-2 shadow-lg">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (matches[0] || typed)) go(matches[0]?.symbol ?? (typed as string));
            }}
            placeholder="Buscar ticker o empresa…"
            aria-label="Buscar ticker o empresa"
            className="bg-background focus-visible:ring-ring w-full rounded border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
          />
          <ul className="mt-1 max-h-72 overflow-auto" role="listbox" aria-label={q ? "Resultados" : "Valores rápidos"}>
            {(q ? matches.map((m) => m.symbol) : QUICK).map((s) => (
              <li key={s}>
                <button type="button" onClick={() => go(s)} aria-current={s === current ? "page" : undefined} className={`hover:bg-muted flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm ${s === current ? "bg-muted" : ""}`}>
                  <span className="font-medium">{s}</span>
                  <span className="text-muted-foreground truncate text-xs">{nameOf(s) ?? (s.endsWith("USDT") ? "Cripto" : "")}</span>
                </button>
              </li>
            ))}
            {q && typed && !matches.some((m) => m.symbol === typed) && (
              <li>
                <button type="button" onClick={() => go(typed)} className="hover:bg-muted w-full rounded px-2 py-1.5 text-left text-sm">
                  Abrir <span className="font-medium">{typed}</span> (fuera del índice)
                </button>
              </li>
            )}
          </ul>
          {!q && <p className="text-muted-foreground px-2 pt-1 text-[11px]">Escribe para buscar entre las 503 empresas del índice, VIX, oro, bonos y otras series macro, o abre cualquier ticker.</p>}
        </div>
      )}
    </div>
  );
}
