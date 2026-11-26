import { isMarketOpen } from "./session";

// Refresh rules of the stock chart (ADR-0018 §6). Pure: the caller passes the clock and the tab visibility.

export type RefreshMode = "5min" | "manual";
export const AUTO_REFRESH_MS = 5 * 60_000;
export const MANUAL_COOLDOWN_MS = 15_000;

/** Auto-refresh only for stocks, with the tab visible and the market open (04:00-20:00 ET with Pre/Post, 09:30-16:00 otherwise). */
export function autoRefreshAllowed(p: { mode: RefreshMode; visible: boolean; nowMs: number; ext: boolean; crypto: boolean }): boolean {
  return p.mode === "5min" && p.visible && !p.crypto && isMarketOpen(p.nowMs, p.ext);
}

/** Is the next automatic refresh due? True once 5 minutes have passed since the last successful one and `autoRefreshAllowed` holds. */
export function autoRefreshDue(p: { lastMs: number; nowMs: number; mode: RefreshMode; visible: boolean; ext: boolean; crypto: boolean }): boolean {
  return autoRefreshAllowed(p) && p.nowMs - p.lastMs >= AUTO_REFRESH_MS;
}

/** Milliseconds left before the manual button works again (0 = ready). */
export const cooldownLeftMs = (lastManualMs: number | null, nowMs: number): number =>
  lastManualMs === null ? 0 : Math.min(MANUAL_COOLDOWN_MS, Math.max(0, MANUAL_COOLDOWN_MS - (nowMs - lastManualMs))); // clamped: a clock that moves back never locks the button for longer

/** Why auto-refresh is idle, for the toolbar tooltip (null = it is running or the mode is manual). */
export function refreshIdleReason(p: { mode: RefreshMode; visible: boolean; nowMs: number; ext: boolean; crypto: boolean }): string | null {
  if (p.crypto) return "Cripto: WebSocket en vivo, sin sondeo";
  if (p.mode !== "5min") return null;
  if (!p.visible) return "Pestaña oculta: en pausa";
  if (!isMarketOpen(p.nowMs, p.ext)) return p.ext ? "Mercado de EE. UU. cerrado (04:00–20:00 ET)" : "Mercado de EE. UU. cerrado (09:30–16:00 ET)";
  return null;
}
