"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { Loading } from "../badges";
import { NAV, ROLE_LABEL } from "./nav";

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { status, user, signOut } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  if (status === "loading") return <Loading className="m-8 h-96" />;
  if (status === "anonymous" || !user) return <AdminLogin />;

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(user.role)) })).filter((g) => g.items.length);
  const active = (href: string) => (href === "/admin" ? pathname === href : pathname.startsWith(href));

  return (
    <div className="flex min-h-dvh flex-1 flex-col lg:flex-row">
      <aside className="border-line/60 lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:shrink-0 lg:overflow-y-auto lg:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <Link href="/admin" className="flex items-center gap-2">
            <Image src="/logo.png" alt="Cinema" width={424} height={120} className="h-8 w-auto" />
            <span className="text-xs text-muted uppercase">Backoffice</span>
          </Link>
          <button className="btn min-h-9 px-3 lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>
            Menu
          </button>
        </div>
        <nav aria-label="Backoffice" className={`${open ? "block" : "hidden"} px-3 pb-4 lg:block`}>
          {groups.map((g) => (
            <div key={g.group} className="mt-3">
              <p className="px-2 text-xs text-muted uppercase">{g.group}</p>
              <ul className="mt-1 space-y-0.5">
                {g.items.map((i) => (
                  <li key={i.href}>
                    <Link
                      href={i.href}
                      onClick={() => setOpen(false)}
                      aria-current={active(i.href) ? "page" : undefined}
                      className={`block rounded-lg px-2 py-1.5 text-sm ${active(i.href) ? "bg-zap/15 font-semibold text-zap" : "text-slate-300 hover:bg-white/5"}`}
                    >
                      {i.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-6 border-t border-line pt-4 text-sm">
            <p className="font-semibold">{user.name}</p>
            <p className="text-xs text-muted">{ROLE_LABEL[user.role]}</p>
            <button onClick={() => void signOut()} className="btn mt-3 min-h-9 w-full">
              Sair
            </button>
          </div>
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-4 lg:p-8">{children}</main>
    </div>
  );
}

function AdminLogin() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      signIn(await call("/auth/login?audience=backoffice", { body: { email: form.get("email"), password: form.get("password") } }));
    } catch (err) {
      setError(err instanceof ApiError && err.code === "VALIDATION_ERROR" ? "Indica o email e a palavra-passe." : messageOf(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="grid flex-1 place-items-center p-4">
      <form onSubmit={submit} className="panel w-full max-w-sm p-6">
        <Image src="/logo.png" alt="Cinema" width={424} height={120} className="mx-auto h-10 w-auto" preload />
        <h1 className="mt-4 text-center text-xl">Backoffice</h1>
        <label className="mt-6 block text-sm text-muted">
          Email
          <input name="email" type="email" required autoComplete="username" className="field mt-1" />
        </label>
        <label className="mt-4 block text-sm text-muted">
          Palavra-passe
          <input name="password" type="password" required autoComplete="current-password" className="field mt-1" />
        </label>
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
        <button disabled={pending} className="btn btn-primary mt-6 w-full">
          {pending ? "A entrar…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
