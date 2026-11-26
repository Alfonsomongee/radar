"use client";

import { useFormStatus } from "react-dom";

/** Submit button with visible progress: the price and history actions take several seconds, and
 * without feedback it looks like nothing happens. Disabled while the action runs (no double clicks). */
export function SubmitButton({ children, pending, title, className }: { children: React.ReactNode; pending: string; title?: string; className?: string }) {
  const { pending: busy } = useFormStatus();
  return (
    <button type="submit" disabled={busy} aria-busy={busy} title={title} className={className ?? "hover:bg-accent h-9 rounded-full border px-4 text-sm transition-colors disabled:opacity-60"}>
      {busy ? `${pending}…` : children}
    </button>
  );
}
