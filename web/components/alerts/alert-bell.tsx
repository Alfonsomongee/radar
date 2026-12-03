"use client";

import { Bell, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALERT_PROFILES,
  type AlertMessage,
  type AlertProfile,
  PROFILE_LABEL,
  SEVERITY_LABEL,
} from "@/lib/alerts/types";
import { cn } from "@/lib/utils";
import { AlertCard } from "./alert-card";

const POLL_MS = 45_000;

export function AlertBell() {
  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"unread" | "all">("unread");
  const [profileFilter, setProfileFilter] = useState<AlertProfile | "all">("all");
  const [messages, setMessages] = useState<AlertMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<AlertMessage | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const seenIdsRef = useRef<Set<string> | null>(null);

  const loadInbox = useCallback(async (status: "unread" | "all", profile: AlertProfile | "all") => {
    try {
      const qs = new URLSearchParams({ status, profile, limit: "30" });
      const res = await fetch(`/api/alerts/messages?${qs}`, { cache: "no-store" });
      if (!res.ok) return null;
      const data = (await res.json()) as { ok?: boolean; messages?: AlertMessage[]; unreadCount?: number };
      return data.ok ? { messages: data.messages ?? [], unreadCount: data.unreadCount ?? 0 } : null;
    } catch {
      return null;
    }
  }, []);

  const fetchInbox = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const res = await loadInbox(statusFilter, profileFilter);
        if (res) {
          setMessages(res.messages);
          setUnreadCount(res.unreadCount);
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [loadInbox, statusFilter, profileFilter],
  );

  useEffect(() => {
    let active = true;
    const checkUnread = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const res = await loadInbox("unread", "all");
      if (!active || !res) return;
      const unread = res.messages;
      setUnreadCount(res.unreadCount);

      if (seenIdsRef.current === null) {
        seenIdsRef.current = new Set(unread.map((m) => m.id));
        return;
      }

      const fresh = unread.find(
        (m) =>
          !seenIdsRef.current?.has(m.id) &&
          (m.severity === "opportunity" || m.severity === "high_conviction"),
      );
      for (const m of unread) seenIdsRef.current.add(m.id);
      if (fresh) setToast(fresh);
    };

    const boot = window.setTimeout(() => {
      void checkUnread();
    }, 0);
    const id = window.setInterval(() => {
      void checkUnread();
    }, POLL_MS);
    const onFocus = () => void checkUnread();
    const onRefresh = () => {
      void checkUnread();
      if (open) {
        void loadInbox(statusFilter, profileFilter).then((res) => {
          if (active && res) {
            setMessages(res.messages);
            setUnreadCount(res.unreadCount);
          }
        });
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("radar:alerts-updated", onRefresh);
    return () => {
      active = false;
      window.clearTimeout(boot);
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("radar:alerts-updated", onRefresh);
    };
  }, [loadInbox, open, statusFilter, profileFilter]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void loadInbox(statusFilter, profileFilter).then((res) => {
      if (!active) return;
      if (res) {
        setMessages(res.messages);
        setUnreadCount(res.unreadCount);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [open, statusFilter, profileFilter, loadInbox]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 9000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/alerts/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "read" }),
      });
      if (res.ok) {
        await fetchInbox({ silent: true });
        window.dispatchEvent(new Event("radar:alerts-updated"));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSnoozeRule = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/alerts/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snooze_rule", hours: 24 }),
      });
      if (res.ok) {
        await fetchInbox({ silent: true });
        window.dispatchEvent(new Event("radar:alerts-updated"));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/alerts/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_all_read" }),
      });
      if (res.ok) {
        await fetchInbox({ silent: true });
        window.dispatchEvent(new Event("radar:alerts-updated"));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={unreadCount > 0 ? `Alertas (${unreadCount} sin leer)` : "Alertas"}
          className="text-muted-foreground hover:text-foreground relative flex size-9 items-center justify-center rounded-full border border-border transition-colors"
        >
          <Bell className="size-4" strokeWidth={1.8} />
          {unreadCount > 0 && (
            <span className="bg-foreground text-background absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Centro de alertas"
            className="bg-popover text-popover-foreground fixed right-3 left-3 top-16 z-50 flex max-h-[80vh] flex-col rounded-xl border border-border shadow-lg sm:absolute sm:top-11 sm:right-0 sm:left-auto sm:w-[440px]"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight">Alertas</h2>
                {unreadCount > 0 && (
                  <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] tabular-nums">
                    {unreadCount} sin leer
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Marcar todas
                  </button>
                )}
                <Link
                  href="/alertas"
                  onClick={() => setOpen(false)}
                  className="text-foreground font-medium underline-offset-4 hover:underline"
                >
                  Reglas →
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2.5 text-xs">
              <div className="mr-2 flex rounded-md border border-border p-0.5">
                {(
                  [
                    { id: "unread", label: "No leídas" },
                    { id: "all", label: "Todas" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStatusFilter(s.id)}
                    className={cn(
                      "rounded px-2 py-0.5 transition-colors",
                      statusFilter === s.id
                        ? "bg-foreground text-background font-medium"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setProfileFilter("all")}
                className={cn(
                  "rounded-full border px-2 py-0.5 transition-colors",
                  profileFilter === "all"
                    ? "border-foreground text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground border-border",
                )}
              >
                Todos
              </button>
              {ALERT_PROFILES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProfileFilter(p)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 transition-colors",
                    profileFilter === p
                      ? "border-foreground text-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground border-border",
                  )}
                >
                  {PROFILE_LABEL[p]}
                </button>
              ))}
            </div>

            <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3">
              {loading && messages.length === 0 ? (
                <p className="text-muted-foreground py-8 text-center text-xs">Cargando alertas…</p>
              ) : messages.length === 0 ? (
                <div className="text-muted-foreground flex flex-col items-center gap-1.5 py-8 text-center text-xs">
                  <p>{statusFilter === "unread" ? "No hay alertas pendientes de lectura." : "Todavía no se han disparado alertas."}</p>
                  <Link href="/alertas" onClick={() => setOpen(false)} className="text-foreground underline underline-offset-4">
                    Revisar o evaluar reglas en /alertas
                  </Link>
                </div>
              ) : (
                messages.map((m) => (
                  <AlertCard
                    key={m.id}
                    message={m}
                    compact
                    busy={busyId === m.id}
                    onMarkRead={handleMarkRead}
                    onSnoozeRule={handleSnoozeRule}
                    onNavigate={() => setOpen(false)}
                  />
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {toast && (
        <aside
          role="status"
          aria-live="polite"
          className="bg-popover text-popover-foreground fixed right-4 bottom-20 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl border border-foreground/20 p-3.5 shadow-lg md:bottom-5"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="bg-gain-soft text-gain rounded px-1.5 py-0.5 font-medium">
              {toast.severity ? SEVERITY_LABEL[toast.severity] : "Alerta"}
            </span>
            <span className="text-muted-foreground">
              {toast.is_provisional ? "Intradía provisional" : "Cierre confirmado"}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Cerrar aviso"
              className="text-muted-foreground hover:text-foreground ml-auto"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div className="text-xs font-medium">{toast.title}</div>
          <p className="text-muted-foreground line-clamp-2 text-[11px] leading-relaxed">{toast.summary}</p>
          <div className="flex items-center gap-3 pt-0.5 text-xs">
            <Link
              href={toast.target_url}
              onClick={() => setToast(null)}
              className="text-foreground inline-flex items-center gap-1 font-medium underline underline-offset-4"
            >
              Ver gráfico
              <ExternalLink className="size-3" />
            </Link>
            <button
              type="button"
              onClick={() => {
                setToast(null);
                setOpen(true);
              }}
              className="text-muted-foreground hover:text-foreground ml-auto text-[11px]"
            >
              Abrir bandeja
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
