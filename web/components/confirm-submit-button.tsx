"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

/** Submit button for deletions: the first click arms it («¿Seguro?») and only a second click within a few
 * seconds submits. Disabled while the action runs, so a double click cannot send it twice. */
export function ConfirmSubmitButton({ children, confirm = "¿Seguro?", pending = "Borrando", title, className }: { children: React.ReactNode; confirm?: string; pending?: string; title?: string; className?: string }) {
  const { pending: busy } = useFormStatus();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy}
      title={title}
      onClick={(e) => {
        if (!armed) {
          e.preventDefault();
          setArmed(true);
        }
      }}
      className={className}
    >
      {busy ? `${pending}…` : armed ? confirm : children}
    </button>
  );
}
