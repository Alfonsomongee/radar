"use client";

import { BellOff, Check, ExternalLink } from "lucide-react";
import Link from "next/link";
import {
  type AlertMessage,
  type AlertSeverity,
  PROFILE_LABEL,
  SEVERITY_LABEL,
} from "@/lib/alerts/types";
import { cn } from "@/lib/utils";

const SEVERITY_BADGE: Record<AlertSeverity, string> = {
  high_conviction: "bg-gain-soft text-gain border-gain/25",
  opportunity: "bg-secondary text-foreground border-border",
  risk_warning: "bg-loss-soft text-loss border-loss/25",
  info: "bg-muted text-muted-foreground border-border",
};

const fmtPrice = (v: number | null | undefined): string =>
  typeof v === "number" && Number.isFinite(v)
    ? `${v.toLocaleString("es-ES", { maximumFractionDigits: v < 10 ? 2 : 0 })} $`
    : "—";

const fmtPct = (v: number | null | undefined, digits = 2): string =>
  typeof v === "number" && Number.isFinite(v)
    ? `${v > 0 ? "+" : ""}${v.toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`
    : "—";

const fmtUtcShort = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export function AlertCard({
  message,
  compact = false,
  busy = false,
  onMarkRead,
  onSnoozeRule,
  onNavigate,
}: {
  message: AlertMessage;
  compact?: boolean;
  busy?: boolean;
  onMarkRead?: (id: string) => void;
  onSnoozeRule?: (id: string) => void;
  onNavigate?: () => void;
}) {
  const sev: AlertSeverity = message.severity ?? "info";
  const snap = message.metrics_snapshot ?? {};
  const unread = message.status === "unread";

  return (
    <article
      className={cn(
        "flex flex-col gap-2.5 rounded-lg border bg-card transition-colors",
        compact ? "p-3" : "p-4",
        unread ? "border-foreground/25" : "border-border opacity-85",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className={cn("inline-flex items-center rounded border px-1.5 py-0.5 font-medium", SEVERITY_BADGE[sev])}>
          {SEVERITY_LABEL[sev]}
        </span>
        <span
          className={cn(
            "inline-flex items-center rounded border px-1.5 py-0.5 font-medium",
            message.is_provisional
              ? "border-warn/30 bg-warn-soft text-warn"
              : "border-border bg-muted text-foreground",
          )}
        >
          {message.is_provisional ? "Intradía provisional" : "Cierre confirmado"}
        </span>
        {message.profile && (
          <span className="text-muted-foreground rounded border border-border px-1.5 py-0.5">
            {PROFILE_LABEL[message.profile]}
          </span>
        )}
        <span className="text-muted-foreground ml-auto tabular-nums">{fmtUtcShort(message.created_at)}</span>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          {unread && <span aria-label="No leída" className="bg-foreground mt-1.5 size-1.5 shrink-0 rounded-full" />}
          <h3 className="text-sm leading-snug font-medium tracking-tight">{message.title}</h3>
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">{message.summary}</p>
      </div>

      <dl className="bg-muted/50 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-md border border-border/60 px-2.5 py-2 text-[11px] tabular-nums sm:grid-cols-5">
        <div>
          <dt className="text-muted-foreground">Precio</dt>
          <dd className="font-medium">{fmtPrice(snap.price)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">ATR 1D</dt>
          <dd className="font-medium">{fmtPrice(snap.atr_1d)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Ref. stop 1,5× ATR</dt>
          <dd className="font-medium">{fmtPrice(snap.stop_1_5x_atr)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Vol YZ</dt>
          <dd className="font-medium">{typeof snap.yz_percentile === "number" ? `p${Math.round(snap.yz_percentile)}` : "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Coinbase Prem.</dt>
          <dd
            className={cn(
              "font-medium",
              typeof snap.coinbase_premium === "number"
                ? snap.coinbase_premium >= 0
                  ? "text-gain"
                  : "text-loss"
                : undefined,
            )}
          >
            {fmtPct(snap.coinbase_premium)}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
        <Link
          href={message.target_url}
          onClick={onNavigate}
          className="bg-foreground text-background hover:bg-foreground/85 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors"
        >
          Ver gráfico
          <ExternalLink className="size-3" />
        </Link>
        {unread && onMarkRead && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onMarkRead(message.id)}
            className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 transition-colors disabled:opacity-50"
          >
            <Check className="size-3" />
            Marcar leída
          </button>
        )}
        {onSnoozeRule && message.status !== "snoozed" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onSnoozeRule(message.id)}
            className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 transition-colors disabled:opacity-50"
          >
            <BellOff className="size-3" />
            Silenciar regla 24h
          </button>
        )}
      </div>
    </article>
  );
}
