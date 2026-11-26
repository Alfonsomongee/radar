import "server-only";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable de entorno ${name}`);
  return v;
}

export const supabaseUrl = () => need("NEXT_PUBLIC_SUPABASE_URL");
export const supabaseKey = () => need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
/** The only email allowed to sign in (SPEC §5). RLS enforces it again via app_allowlist. */
export const allowedEmail = () => need("ALLOWED_EMAIL").trim().toLowerCase();
