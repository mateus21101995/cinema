"use client";

import Link from "next/link";
import { useSignedInName } from "@/lib/account/device";

/** "Entrar" ou "A minha conta" no cabeçalho, sem pedir nada à API (lê a marca guardada no dispositivo). */
export function AccountLink() {
  const name = useSignedInName();
  return (
    <Link
      href={name ? "/conta" : "/conta/entrar"}
      className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border border-line px-3 text-sm font-semibold transition hover:bg-white/10"
    >
      <span aria-hidden className="grid size-6 place-items-center rounded-full bg-zap/20 text-xs text-zap">
        {name ? name.slice(0, 1).toUpperCase() : "→"}
      </span>
      {name ? <span>A minha conta</span> : <span>Entrar</span>}
    </Link>
  );
}
