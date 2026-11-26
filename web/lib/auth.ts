import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { allowedEmail } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type User = { id: string; email: string };

/** Data Access Layer: verified user (JWT checked by getClaims) and allowlisted email.
 * Every page and Server Action calls it; RLS checks the allowlist again in Postgres. */
export const requireUser = cache(async (): Promise<User> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const email = typeof claims?.email === "string" ? claims.email.toLowerCase() : "";
  if (error || !claims?.sub) redirect("/login");
  if (email !== allowedEmail()) {
    await supabase.auth.signOut();
    redirect("/login?error=denied");
  }
  return { id: claims.sub, email };
});
