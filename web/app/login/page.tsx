import Link from "next/link";
import { sendMagicLink, verifyCode } from "./actions";
import { SubmitButton } from "./submit-button";

const ERRORS: Record<string, string> = {
  denied: "Esta cuenta no tiene acceso.",
  send: "No se pudo enviar el código. Inténtalo de nuevo en unos minutos.",
  code: "El código no es válido o ha caducado. Revísalo o pide otro.",
  expired: "Ha pasado demasiado tiempo. Vuelve a pedir el código.",
  link: "El enlace no es válido o ha caducado. Pide otro.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-col gap-1">
        <h1 className="text-[44px] leading-none font-light tracking-[-0.03em]">Radar</h1>
        <p className="text-muted-foreground text-sm">S&amp;P 500 y patrimonio. Acceso privado.</p>
      </div>
      {sp.sent ? (
        <form action={verifyCode} className="flex flex-col gap-3">
          <p className="text-sm">Si el email está autorizado, te llegará un correo con un código. Escríbelo aquí.</p>
          <label htmlFor="code" className="text-muted-foreground text-sm">
            Código
          </label>
          <input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,12}"
            required
            autoFocus
            className="border-input focus-visible:border-ring h-11 rounded-lg border bg-transparent px-3 text-[20px] tracking-[0.3em] tabular-nums"
          />
          <SubmitButton pending="Comprobando…">Entrar</SubmitButton>
          <Link href="/login" className="text-muted-foreground text-sm underline underline-offset-4">
            Pedir otro código
          </Link>
        </form>
      ) : (
        <form action={sendMagicLink} className="flex flex-col gap-3">
          <label htmlFor="email" className="text-muted-foreground text-sm">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            className="border-input focus-visible:border-ring h-11 rounded-lg border bg-transparent px-3 text-[15px]"
          />
          <SubmitButton pending="Enviando…">Enviar código</SubmitButton>
        </form>
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </main>
  );
}
