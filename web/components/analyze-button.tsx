"use client";

import { useFormStatus } from "react-dom";

/** Submit button of a Server Action that can take ~30-60 s (the model call): shows progress and blocks double clicks. */
export function AnalyzeButton({ label = "Analizar ahora", busy = "Analizando… puede tardar hasta un minuto" }: { label?: string; busy?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="bg-foreground text-background h-9 rounded-md px-4 text-sm disabled:opacity-60">
      {pending ? busy : label}
    </button>
  );
}
