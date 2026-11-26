"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/** A button that opens a small floating panel; it closes on a click outside, on Escape and (optionally) when something inside is chosen. */
export function Menu({ label, title, children, align = "left", width = "w-64", closeOnPick = false, className = "" }: { label: ReactNode; title?: string; children: ReactNode; align?: "left" | "right"; width?: string; closeOnPick?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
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
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="true" aria-expanded={open} title={title} onClick={() => setOpen((o) => !o)} className={`hover:bg-muted inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-sm ${open ? "bg-muted" : ""} ${className}`}>
        {label}
        <span aria-hidden className="text-muted-foreground text-[10px]">
          ▾
        </span>
      </button>
      {open && (
        <div onClick={closeOnPick ? () => setOpen(false) : undefined} className={`bg-background absolute top-full z-40 mt-1 ${width} ${align === "right" ? "right-0" : "left-0"} rounded-md border p-2 shadow-lg`}>
          {children}
        </div>
      )}
    </div>
  );
}
