import Link from "next/link";
import type { ReactNode } from "react";
import { REGIME_LABEL, isRegimeState } from "@/lib/strategy";
import { cn } from "@/lib/utils";

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-medium tracking-tight">{title}</h2>
        {aside && <div className="text-muted-foreground text-sm [&_a]:hover:text-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-t pt-3">
      <div className="text-muted-foreground text-[13px]">{label}</div>
      <div className="text-xl font-normal tracking-tight tabular-nums">{value}</div>
      {hint && <div className="text-muted-foreground text-xs">{hint}</div>}
    </div>
  );
}

const REGIME_TONE: Record<string, string> = {
  STRESS: "bg-loss",
  DEFENSIVE: "bg-warn",
  NEUTRAL: "bg-muted-foreground",
  RISK_ON: "bg-gain",
};

export function RegimeBadge({ state }: { state: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={cn("size-2 rounded-full", REGIME_TONE[state] ?? "bg-muted-foreground")} />
      {isRegimeState(state) ? REGIME_LABEL[state] : state}
    </span>
  );
}

export function Pass({ ok }: { ok: boolean | null | undefined }) {
  if (ok === null || ok === undefined) return <span className="text-muted-foreground">N/A</span>;
  return ok ? <span className="text-gain" aria-label="cumple">✓</span> : <span className="text-loss" aria-label="no cumple">✗</span>;
}

export function TickerLink({ symbol }: { symbol: string }) {
  return (
    <Link href={`/ticker/${encodeURIComponent(symbol)}`} className="font-medium underline-offset-4 hover:underline">
      {symbol}
    </Link>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full text-sm tabular-nums">
        <thead className="text-muted-foreground text-left text-xs">
          <tr className="border-b">
            {head.map((h, i) => (
              <th key={i} className="px-3 py-2 font-normal whitespace-nowrap first:pl-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y [&_td:first-child]:pl-0">
          {hasRows ? (
            children
          ) : (
            <tr>
              <td colSpan={head.length} className="text-muted-foreground px-3 py-6 text-center">
                {empty ?? "Sin datos."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("px-3 py-2.5 whitespace-nowrap", className)}>{children}</td>;
}

export const inputCls = "h-10 rounded-lg border border-input bg-transparent px-3 text-sm focus-visible:border-ring";
