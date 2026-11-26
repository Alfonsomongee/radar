"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";

/** Disabled while the form is sending, so a double click doesn't send it twice. */
export function SubmitButton({ children, pending }: { children: string; pending: string }) {
  const { pending: busy } = useFormStatus();
  return (
    <Button type="submit" disabled={busy} className="h-11 rounded-lg text-[15px]">
      {busy ? pending : children}
    </Button>
  );
}
