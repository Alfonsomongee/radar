"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { type CategoryId, groupByCategory, meanChange, type SymbolInfo, type WatchItem } from "@/lib/charts/categories";
import { carryState, type ChartState } from "@/lib/charts/chart-state";
import { MACRO, macroSpec, searchMacro } from "@/lib/charts/macro";
import type { Quote } from "@/lib/charts/quotes";
import { addSymbol, removeSymbol } from "@/lib/charts/watchlist";
import { num } from "@/lib/format";
import { Menu } from "./menu";
import { useQuotes } from "./use-quotes";
import { getWatchlist, resetWatchlistStore, SERVER_WATCHLIST, setWatchlist, subscribeWatchlist } from "./watchlist-store";

type Item = WatchItem;

const pct = (x: number) => `${x > 0 ? "+" : ""}${x.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const pp = (x: number) => `${x > 0 ? "+" : ""}${x.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pp`;
/** Macro series quoted as a yield (percent) show the change in percentage points; the rest show the relative change. */
const isYield = (symbol: string) => macroSpec(symbol)?.unit === "%";
const tone = (q: Quote | undefined) => (q?.chgPct == null || q.chgPct === 0 ? "text-muted-foreground" : q.chgPct > 0 ? "text-green-600" : "text-red-600");

/** Right-hand watchlist: the symbols grouped by CATEGORY (sector, ETFs, macro series, crypto; see `categories.ts`) with last price and change, each category
 * collapsible and showing its mean daily change. Click to open a symbol, add (stocks, ETFs, VIX / gold / bonds...) or remove any of them. The list is saved only in
 * this browser (`localStorage`). Display only. */
export function WatchlistPanel({ current, state, items, onCollapse }: { current: string; state: ChartState; items: Item[]; onCollapse: () => void }) {
  const router = useRouter();
  const list = useSyncExternalStore(subscribeWatchlist, getWatchlist, () => SERVER_WATCHLIST);
  const { quotes, error, loading } = useQuotes(list);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<CategoryId>>(new Set());
  const nameOf = useMemo(() => new Map(items.map((i) => [i.symbol, i.name])), [items]);
  const infoOf = useMemo(() => new Map<string, SymbolInfo>(items.map((i) => [i.symbol, { sector: i.sector, industry: i.industry }])), [items]);
  const groups = useMemo(() => groupByCategory(list, (s) => infoOf.get(s)), [list, infoOf]);
  const toggle = (id: CategoryId) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const matches = useMemo(() => {
    const n = q.trim().toUpperCase();
    if (!n) return [];
    const starts = items.filter((i) => i.symbol.startsWith(n));
    const names = items.filter((i) => !i.symbol.startsWith(n) && i.name.toUpperCase().includes(n));
    const macro = searchMacro(q).filter((m) => !starts.some((x) => x.symbol === m.symbol));
    return [...starts, ...macro, ...names].slice(0, 6);
  }, [q, items]);
  const macroChips = Object.keys(MACRO).filter((s) => !list.includes(s));

  const add = (raw: string) => {
    const r = addSymbol(list, raw);
    setMessage(r.error);
    if (r.added) {
      setWatchlist(r.list);
      setQ("");
    }
  };
  const go = (symbol: string) => {
    if (symbol === current) return;
    const qs = carryState(state, current, symbol);
    router.push(`/graficos/${encodeURIComponent(symbol)}${qs ? `?${qs}` : ""}`);
  };

  return (
    <aside aria-label="Lista de seguimiento" className="bg-background flex h-full min-h-72 flex-col rounded-md border text-sm">
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <h2 className="mr-auto text-sm font-semibold">Lista de seguimiento</h2>
        <button type="button" onClick={() => setAdding((a) => !a)} aria-pressed={adding} aria-label="Añadir valor" title="Añadir un valor a la lista" className={`grid size-7 place-items-center rounded text-base leading-none ${adding ? "bg-foreground text-background" : "hover:bg-muted"}`}>
          +
        </button>
        <Menu label={<span aria-hidden>⋯</span>} title="Más opciones" align="right" width="w-72" className="!px-1.5" closeOnPick>
          <button type="button" onClick={resetWatchlistStore} className="hover:bg-muted w-full rounded px-2 py-1.5 text-left text-sm">
            Restablecer la lista inicial
          </button>
          <p className="text-muted-foreground mt-1 border-t px-2 pt-1.5 text-[11px] leading-snug">
            La lista se guarda solo en este navegador. Acciones y ETF con unos 15 min de retraso (Alpaca SIP, variación frente al cierre anterior); macro de Yahoo (diario); cripto de Binance en 24 h.
          </p>
          <p className="text-muted-foreground mt-1.5 px-2 text-[11px] leading-snug">Series macro (índices, VIX, rendimientos de bonos, oro, plata, petróleo y dólar): velas diarias de Yahoo Finance, sin volumen. Para un equivalente con volumen e intradía usa ETF (SPY, QQQ, GLD, TLT, UUP…).</p>
        </Menu>
        <button type="button" onClick={onCollapse} aria-label="Ocultar la lista" title="Ocultar la lista" className="hover:bg-muted grid size-7 place-items-center rounded">
          <span aria-hidden>»</span>
        </button>
      </div>

      {adding && (
        <div className="border-b p-2">
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setMessage(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && q.trim()) add(matches[0]?.symbol ?? q);
              if (e.key === "Escape") setAdding(false);
            }}
            placeholder="Ticker o empresa y Enter"
            aria-label="Añadir ticker o empresa"
            className="bg-background focus-visible:ring-ring w-full rounded border px-2 py-1 outline-none focus-visible:ring-2"
          />
          {matches.length > 0 && (
            <ul className="mt-1" role="listbox" aria-label="Sugerencias">
              {matches.map((m) => (
                <li key={m.symbol}>
                  <button type="button" onClick={() => add(m.symbol)} disabled={list.includes(m.symbol)} className="hover:bg-muted flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left disabled:opacity-50">
                    <span className="font-medium">{m.symbol}</span>
                    <span className="text-muted-foreground truncate text-xs">{list.includes(m.symbol) ? "ya está" : m.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!q && macroChips.length > 0 && (
            <div className="mt-2">
              <p className="text-muted-foreground mb-1 text-[10px] font-semibold tracking-wide uppercase">Mercado y macro</p>
              <div className="flex flex-wrap gap-1">
                {macroChips.map((s) => (
                  <button key={s} type="button" onClick={() => add(s)} title={macroSpec(s)?.name} className="hover:bg-muted rounded border px-1.5 py-0.5 text-xs">
                    + {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!list.includes(current) && (
            <button type="button" onClick={() => add(current)} className="hover:bg-muted mt-1 w-full rounded border px-2 py-1 text-left text-xs">
              Añadir el valor actual: <span className="font-medium">{current}</span>
            </button>
          )}
          {message && (
            <p role="alert" className="mt-1 text-xs text-amber-600">
              {message}
            </p>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 && <p className="text-muted-foreground p-4 text-center text-xs">La lista está vacía. Pulsa + para añadir valores.</p>}
        {groups.map(({ id, label, symbols }) => {
          const open = !collapsed.has(id);
          const mean = meanChange(symbols, (s) => quotes[s]?.chgPct);
          return (
            <section key={id} aria-label={label}>
              <h3 className="bg-muted/40 sticky top-0 z-10">
                <button type="button" onClick={() => toggle(id)} aria-expanded={open} className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1.5 px-2 py-1 text-left text-[10px] font-semibold tracking-wide uppercase">
                  <span aria-hidden className="w-2.5">
                    {open ? "▾" : "▸"}
                  </span>
                  <span className="truncate">{label}</span>
                  <span className="font-normal">({symbols.length})</span>
                  {mean !== null && (
                    <span className={`ml-auto font-normal tabular-nums normal-case ${mean === 0 ? "" : mean > 0 ? "text-green-600" : "text-red-600"}`} title="Variación media del día de los valores de la categoría">
                      {pct(mean)}
                    </span>
                  )}
                </button>
              </h3>
              {open && (
                <ul>
                  {symbols.map((s) => {
                    const quote = quotes[s];
                    const active = s === current;
                    const yieldQuote = isYield(s);
                    return (
                      <li key={s} className={`group flex items-center ${active ? "bg-muted" : "hover:bg-muted/50"}`}>
                        <button type="button" onClick={() => go(s)} aria-current={active ? "page" : undefined} title={macroSpec(s)?.name ?? nameOf.get(s) ?? (id === "cripto" ? "Cripto (Binance)" : s)} className="grid min-w-0 flex-1 grid-cols-[1fr_auto_4.5rem] items-center gap-2 px-2 py-1.5 text-left">
                          <span className="truncate font-medium">{s}</span>
                          <span className="tabular-nums">{quote ? `${num(quote.last, 2)}${yieldQuote ? " %" : ""}` : <span className="text-muted-foreground">{loading ? "…" : "—"}</span>}</span>
                          <span className={`text-right tabular-nums ${tone(quote)}`}>{yieldQuote ? (quote?.chg != null ? pp(quote.chg) : "—") : quote?.chgPct != null ? pct(quote.chgPct) : "—"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setWatchlist(removeSymbol(list, s))}
                          aria-label={`Quitar ${s} de la lista`}
                          title={`Quitar ${s}`}
                          className="text-muted-foreground hover:text-foreground mr-1 grid size-6 shrink-0 place-items-center rounded opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                        >
                          <span aria-hidden>×</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {error && (
        <p role="status" className="border-t px-2 py-1 text-[11px] text-amber-600">
          {error}
        </p>
      )}
    </aside>
  );
}
