"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useOnline } from "@/lib/account/device";
import { useAuth } from "@/lib/auth";
import { Loading } from "../badges";
import { useSignOut } from "./customer-auth";

const TABS = [
  { href: "/conta", label: "Resumo" },
  { href: "/conta/bilhetes", label: "Os meus bilhetes" },
  { href: "/conta/pontos", label: "Cinema Fã" },
  { href: "/conta/dados", label: "Dados" },
] as const;

type Tab = (typeof TABS)[number]["href"];

/**
 * Moldura das páginas da conta: exige sessão iniciada (senão vai para /conta/entrar).
 * Com `offline`, sem internet mostra o conteúdo mesmo sem sessão (bilhetes guardados no dispositivo).
 */
export function AccountArea({ active, offline, children }: { active: Tab; offline?: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const { status, user } = useAuth();
  const online = useOnline();
  const signOut = useSignOut();
  const allowed = status === "authenticated" || (offline && !online);

  useEffect(() => {
    if (status === "anonymous" && online) router.replace(`/conta/entrar?next=${encodeURIComponent(active)}`);
  }, [active, online, router, status]);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">A minha conta</p>
          <h1 className="text-3xl">{user ? `Olá, ${user.name.split(" ")[0]}` : "Os meus bilhetes"}</h1>
        </div>
        {status === "authenticated" && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await signOut();
              router.replace("/");
            }}
          >
            Sair
          </button>
        )}
      </div>
      <nav aria-label="Conta" className="-mx-4 mt-5 overflow-x-auto px-4">
        <ul className="flex gap-1 border-b border-line text-sm font-semibold whitespace-nowrap">
          {TABS.map((tab) => (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={tab.href === active ? "page" : undefined}
                className={`relative inline-block px-3 py-3 transition hover:text-white ${tab.href === active ? "text-white" : "text-muted"}`}
              >
                {tab.label}
                {tab.href === active && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded bg-rainbow" />}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-6">{allowed ? children : <Loading />}</div>
    </div>
  );
}
