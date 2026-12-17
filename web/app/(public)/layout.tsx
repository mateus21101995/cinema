import { Suspense } from "react";
import { AccountLink } from "@/components/account/account-link";
import { Logo } from "@/components/logo";
import { Links, NavLinks } from "@/components/nav-links";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line/60 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-1 px-4 py-2">
          <Logo />
          <div className="order-last w-full sm:order-none sm:w-auto">
            <Suspense fallback={<Links />}>
              <NavLinks />
            </Suspense>
          </div>
          <form action="/filmes" role="search" className="ml-auto min-w-0 flex-1 sm:max-w-60">
            <input
              type="search"
              name="q"
              maxLength={80}
              aria-label="Pesquisar filmes"
              placeholder="Pesquisar filmes…"
              className="field min-h-10 rounded-full px-4 sm:text-sm"
            />
          </form>
          <AccountLink />
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mt-16 border-t border-line/60 py-8 text-center text-sm text-muted">
        <p>Belas Shopping · Kilamba · Talatona · Viana</p>
        <p className="mt-2 flex justify-center gap-4">
          <a href="/termos" className="hover:text-white">
            Termos e condições
          </a>
          <a href="/privacidade" className="hover:text-white">
            Privacidade
          </a>
        </p>
      </footer>
    </>
  );
}
