"use client";

import { useSyncExternalStore } from "react";
import { THEME_KEY, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: { key: ThemeChoice; label: string }[] = [
  { key: "system", label: "Como el sistema" },
  { key: "light", label: "Claro" },
  { key: "dark", label: "Oscuro" },
];

const EVENT = "radar:theme";
const read = () => (localStorage.getItem(THEME_KEY) as ThemeChoice | null) ?? "system";
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

/** Light / dark / system, saved in this browser. Charts pick it up on the next page load. */
export function ThemeSwitch() {
  const choice = useSyncExternalStore(subscribe, read, () => "system" as ThemeChoice);
  const pick = (c: ThemeChoice) => {
    localStorage.setItem(THEME_KEY, c);
    (window as unknown as { __radarTheme?: () => void }).__radarTheme?.();
    window.dispatchEvent(new Event(EVENT));
  };
  return (
    <div role="radiogroup" aria-label="Tema" className="flex gap-1 text-[13px]">
      {OPTIONS.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={choice === o.key} onClick={() => pick(o.key)} className={cn("rounded-full px-3 py-1 transition-colors", choice === o.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground border")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
