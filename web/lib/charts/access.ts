// Access decision of the chart-data Route Handler (ADR-0018 §7). Pure so it can be tested without Supabase.
export type Access = { ok: true } | { ok: false; status: 401 | 403; error: string };

export function decideAccess(claims: { sub?: unknown; email?: unknown } | null | undefined, allowedEmail: string): Access {
  if (!claims || typeof claims.sub !== "string" || !claims.sub) return { ok: false, status: 401, error: "No autenticado" };
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email || email !== allowedEmail.trim().toLowerCase()) return { ok: false, status: 403, error: "Usuario no autorizado" };
  return { ok: true };
}
