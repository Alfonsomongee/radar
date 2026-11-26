"use client";

import { type ReactNode, useState } from "react";

/** Minimal tabs: only the active panel is mounted (the TradingView widget loads on demand). */
export function Tabs({ tabs, initial }: { tabs: { id: string; label: string; content: ReactNode }[]; initial?: string }) {
  const [active, setActive] = useState(tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id);
  return (
    <div className="flex flex-col gap-8">
      <div role="tablist" className="flex gap-5 overflow-x-auto border-b text-sm">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            onClick={() => setActive(t.id)}
            className={`-mb-px border-b-2 py-2.5 whitespace-nowrap transition-colors ${active === t.id ? "border-foreground text-foreground" : "text-muted-foreground hover:text-foreground border-transparent"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.find((t) => t.id === active)?.content}
    </div>
  );
}
