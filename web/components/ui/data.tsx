// Building blocks of the sober layout: one hero figure, signed deltas, list rows instead of
// bordered cards, period switches as links, empty states and loading skeletons.
import Link from "next/link";
import type { ReactNode } from "react";
import { tone } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONE_TEXT = { gain: "text-gain", loss: "text-loss", flat: "text-muted-foreground" } as const;

/** Colours its children by the sign of `value` (gain/loss/flat). */
export function Delta({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  return <span className={cn("tabular-nums", TONE_TEXT[tone(value)], className)}>{children}</span>;
}

/** The page's one big number, with its label and an optional change line. */
export function Figure({ label, value, change, size = "hero" }: { label?: ReactNode; value: ReactNode; change?: ReactNode; size?: "hero" | "md" }) {
  return (
    <div className="flex flex-col gap-1">
      {label && <div className="text-muted-foreground text-sm">{label}</div>}
      <div className={cn("leading-none font-light tracking-[-0.03em] tabular-nums", size === "hero" ? "text-[44px] md:text-[56px]" : "text-[32px]")}>{value}</div>
      {change && <div className="mt-1 text-[15px]">{change}</div>}
    </div>
  );
}

/** Two-letter circle standing in for a logo. */
export function Monogram({ text, className }: { text: string; className?: string }) {
  const t = text.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "·";
  return <span aria-hidden className={cn("bg-muted text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-medium", className)}>{t}</span>;
}

/** One line of a list: lead (monogram), title + meta, value + sub on the right. */
export function ListRow({ href, lead, title, meta, value, sub }: { href?: string; lead?: ReactNode; title: ReactNode; meta?: ReactNode; value?: ReactNode; sub?: ReactNode }) {
  const body = (
    <>
      {lead}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px]">{title}</div>
        {meta && <div className="text-muted-foreground truncate text-[13px]">{meta}</div>}
      </div>
      {(value !== undefined || sub !== undefined) && (
        <div className="shrink-0 text-right tabular-nums">
          {value !== undefined && <div className="text-[15px]">{value}</div>}
          {sub !== undefined && <div className="text-[13px]">{sub}</div>}
        </div>
      )}
    </>
  );
  const cls = "flex items-center gap-3 py-3";
  const link = cn(cls, "hover:bg-accent/60 -mx-2 rounded-md px-2 transition-colors");
  return (
    <li className="border-b last:border-b-0">
      {href && /^https?:/.test(href) ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={link}>
          {body}
        </a>
      ) : href ? (
        <Link href={href} className={link}>
          {body}
        </Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("flex flex-col", className)}>{children}</ul>;
}

/** A row of mutually exclusive choices as links (works in Server Components). */
export function Segmented({ items, active, label }: { items: { key: string; label: string; href: string }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="flex gap-1 text-[13px]">
      {items.map((i) => (
        <Link key={i.key} href={i.href} scroll={false} aria-current={i.key === active ? "true" : undefined} className={cn("rounded-full px-3 py-1 transition-colors", i.key === active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** What to do when there is nothing to show. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 border-t py-6">
      <div className="text-[15px]">{title}</div>
      {children && <div className="text-muted-foreground max-w-prose text-sm">{children}</div>}
      {action && <div className="mt-2 text-sm">{action}</div>}
    </div>
  );
}

/** A small label + value pair for dense facts (key statistics). */
export function KeyValue({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2.5 text-sm last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right tabular-nums">
        {value}
        {hint && <span className="text-muted-foreground ml-1 text-xs">{hint}</span>}
      </span>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("bg-muted animate-pulse rounded-md", className)} />;
}

/** Generic page skeleton for loading.tsx. */
export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Cargando">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-48 w-full" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
