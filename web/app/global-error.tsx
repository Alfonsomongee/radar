"use client";

import { useEffect } from "react";

/** The root or app layout failed (session check, search index). Renders its own document, without the app
 * styles, so it is styled inline and follows the OS colour scheme. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "12vh 24px", colorScheme: "light dark" }}>
        <title>Error · Radar</title>
        <main style={{ maxWidth: 560, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
          <h1 style={{ fontSize: 20, fontWeight: 500, margin: 0 }}>Radar no ha podido arrancar</h1>
          <p style={{ margin: 0, opacity: 0.7, fontSize: 14 }}>
            Ha fallado la comprobación de la sesión o la carga inicial. Los datos no se han modificado.
          </p>
          <div style={{ display: "flex", gap: 16, alignItems: "center", fontSize: 14 }}>
            <button type="button" onClick={() => retry()} style={{ height: 36, padding: "0 16px", borderRadius: 999, border: "1px solid currentColor", background: "transparent", color: "inherit", cursor: "pointer" }}>
              Reintentar
            </button>
            <a href="/login" style={{ color: "inherit" }}>
              Volver a entrar
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
