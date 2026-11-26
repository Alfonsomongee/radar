"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { rankSearch, type SearchItem } from "./search";

/** Ctrl/⌘ K (or the search button): find a stock of the index, a holding or a page. */
export function CommandSearch({ items }: { items: SearchItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const openRef = useRef(false);
  const results = useMemo(() => rankSearch(items, q, 12), [items, q]);

  useEffect(() => {
    const show = () => {
      setQ("");
      setSel(0);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (openRef.current) setOpen(false);
        else show();
      } else if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        show();
      }
    };
    const onOpen = () => show();
    window.addEventListener("keydown", onKey);
    window.addEventListener("radar:search", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("radar:search", onOpen);
    };
  }, []);

  useEffect(() => {
    openRef.current = open;
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  if (!open) return null;
  const go = (it: SearchItem | undefined) => {
    if (!it) return;
    setOpen(false);
    router.push(it.href);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh]" onMouseDown={() => setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Buscar" className="bg-popover text-popover-foreground w-full max-w-lg overflow-hidden rounded-xl border shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="text-muted-foreground size-4" strokeWidth={1.8} />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter") go(results[sel]);
            }}
            placeholder="NVDA, Apple, Fiscal…"
            aria-label="Buscar un valor o una página"
            className="h-12 w-full bg-transparent text-[15px] outline-none"
          />
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-1" role="listbox">
          {results.length === 0 && <li className="text-muted-foreground px-4 py-6 text-center text-sm">Nada coincide con «{q}».</li>}
          {results.map((r, i) => (
            <li key={r.href} role="option" aria-selected={i === sel}>
              <button type="button" onMouseEnter={() => setSel(i)} onClick={() => go(r)} className={cn("flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm", i === sel && "bg-accent")}>
                <span className="w-14 shrink-0 font-medium">{r.code}</span>
                <span className="text-muted-foreground min-w-0 flex-1 truncate">{r.label}</span>
                <span className="text-muted-foreground shrink-0 text-xs">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
