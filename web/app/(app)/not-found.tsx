import Link from "next/link";

/** A ticker, instrument, movement or week that does not exist (notFound() in its page). */
export default function NotFound() {
  return (
    <div className="flex flex-col items-start gap-3 border-t py-8">
      <h1 className="text-xl font-medium">No existe</h1>
      <p className="text-muted-foreground max-w-prose text-sm">
        El valor, el movimiento o la semana que buscas no está en los datos. Comprueba el enlace o búscalo con Ctrl K.
      </p>
      <Link href="/" className="text-sm underline">
        Volver al inicio
      </Link>
    </div>
  );
}
