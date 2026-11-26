"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { allowedEmail } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

// The email typed in step 1, kept for step 2 (the code) so it never goes in the URL.
const EMAIL_COOKIE = "login_email";

/** Sends a one-time code (and link) only to ALLOWED_EMAIL; the answer is the same for any address. */
export async function sendMagicLink(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (email && email === allowedEmail()) {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${proto}://${host}/auth/confirm`, shouldCreateUser: true },
    });
    // A second request within a minute is refused, but the code from the first one is valid.
    if (error && error.code !== "over_email_send_rate_limit") redirect("/login?error=send");
  }
  (await cookies()).set(EMAIL_COOKIE, email, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/login",
    maxAge: 15 * 60,
  });
  redirect("/login?sent=1");
}

/** Step 2: the code from the email. Works in any browser, unlike the link (PKCE). */
export async function verifyCode(formData: FormData) {
  const token = String(formData.get("code") ?? "").replace(/\s+/g, "");
  const jar = await cookies();
  const email = jar.get(EMAIL_COOKIE)?.value ?? "";
  if (!email) redirect("/login?error=expired");
  if (!/^\d{6,10}$/.test(token) || email !== allowedEmail()) redirect("/login?sent=1&error=code");
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) redirect("/login?sent=1&error=code");
  jar.delete({ name: EMAIL_COOKIE, path: "/login" });
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
