"use client";

import Link from "next/link";
import { useEffect, useTransition } from "react";

/** A page of the app failed to load (usually a Supabase query): keep the navigation, say what happened and
 * offer to retry. The server error is never shown; its digest matches the server logs. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const [busy, start] = useTransition();
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="flex flex-col items-start gap-3 border-t py-8">
      <h1 className="text-xl font-medium">No se ha podido cargar esta página</h1>
      <p className="text-muted-foreground max-w-prose text-sm">
        Ha fallado la lectura de datos, normalmente por un corte de conexión con la base de datos. Los datos no se han
        modificado. Prueba otra vez; si sigue fallando, mira el estado del sistema.
      </p>
      <div className="flex items-center gap-4 text-sm">
        <button type="button" disabled={busy} aria-busy={busy} onClick={() => start(() => retry())} className="bg-foreground text-background h-9 rounded-full px-4 disabled:opacity-60">
          {busy ? "Reintentando…" : "Reintentar"}
        </button>
        <Link href="/estado" className="underline">
          Estado del sistema
        </Link>
      </div>
      {digest && <p className="text-muted-foreground text-xs">Referencia del error: {digest}</p>}
    </div>
  );
}
