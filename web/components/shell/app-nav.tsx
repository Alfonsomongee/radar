"use client";

import { ChartNoAxesColumn, House, Search, Settings2, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AlertBell } from "@/components/alerts/alert-bell";
import { cn } from "@/lib/utils";
import { activePage, activeSection, SECTIONS, type NavSection } from "./nav";

const ICON: Record<NavSection["id"], ReactNode> = {
  inicio: <House className="size-5" strokeWidth={1.6} />,
  radar: <ChartNoAxesColumn className="size-5" strokeWidth={1.6} />,
  patrimonio: <Wallet className="size-5" strokeWidth={1.6} />,
  sistema: <Settings2 className="size-5" strokeWidth={1.6} />,
};

export function openSearch() {
  window.dispatchEvent(new Event("radar:search"));
}

/** Top bar (sections + search + alerts) and, below it, the tabs of the current section. */
export function TopNav({ signOut }: { signOut: ReactNode }) {
  const path = usePathname();
  const section = activeSection(path);
  const page = activePage(path, section);
  return (
    <header className="bg-background/90 sticky top-0 z-30 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-4 px-5 md:gap-6">
        <Link href="/" className="text-[15px] font-semibold tracking-tight">
          Radar
        </Link>
        <nav aria-label="Apartados" className="hidden items-center gap-5 text-sm md:flex">
          {SECTIONS.map((s) => (
            <Link key={s.id} href={s.href} aria-current={s.id === section.id ? "page" : undefined} className={cn("py-1 transition-colors", s.id === section.id ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground")}>
              {s.label}
            </Link>
          ))}
        </nav>
        <button type="button" onClick={openSearch} className="text-muted-foreground hover:text-foreground ml-auto flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors md:min-w-56" aria-label="Buscar un valor">
          <Search className="size-4" strokeWidth={1.8} />
          <span className="hidden md:inline">Buscar un valor</span>
          <kbd className="ml-auto hidden text-xs md:inline">Ctrl K</kbd>
        </button>
        <AlertBell />
        <div className="hidden md:block">{signOut}</div>
      </div>
      {section.pages.length > 0 && (
        <nav aria-label={section.label} className="mx-auto w-full max-w-5xl overflow-x-auto px-5">
          <ul className="flex gap-5 border-b text-sm">
            {section.pages.map((p) => {
              const on = p.href === page?.href;
              return (
                <li key={p.href}>
                  <Link href={p.href} aria-current={on ? "page" : undefined} className={cn("-mb-px block border-b-2 py-2.5 whitespace-nowrap transition-colors", on ? "border-foreground text-foreground" : "text-muted-foreground hover:text-foreground border-transparent")}>
                    {p.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </header>
  );
}

/** Mobile: the four sections as a bottom tab bar. */
export function BottomNav() {
  const path = usePathname();
  const section = activeSection(path);
  return (
    <nav aria-label="Apartados" className="bg-background/95 fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <ul className="grid grid-cols-4">
        {SECTIONS.map((s) => {
          const on = s.id === section.id;
          return (
            <li key={s.id}>
              <Link href={s.href} aria-current={on ? "page" : undefined} className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px]", on ? "text-foreground" : "text-muted-foreground")}>
                {ICON[s.id]}
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
