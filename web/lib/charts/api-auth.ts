import "server-only";
import { allowedEmail } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { type Access, decideAccess } from "./access";

/** Session + allow-listed email check for Route Handlers. Unlike `requireUser` it never redirects or signs out: it returns 401/403. */
export async function authorizeRequest(): Promise<Access> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error) return { ok: false, status: 401, error: "No autenticado" };
  return decideAccess(data?.claims, allowedEmail());
}
