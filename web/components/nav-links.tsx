"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/filmes", label: "Em exibição" },
  { href: "/brevemente", label: "Brevemente" },
  { href: "/cinemas", label: "Cinemas" },
];

export function NavLinks() {
  return <Links pathname={usePathname()} />;
}

/** Também serve de conteúdo provisório enquanto o endereço não é conhecido. */
export function Links({ pathname = "" }: { pathname?: string }) {
  return (
    <nav aria-label="Principal" className="flex gap-5 text-sm font-medium whitespace-nowrap">
      {LINKS.map(({ href, label }) => {
        const active = pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`relative py-2 transition hover:text-white ${active ? "text-white" : "text-muted"}`}
          >
            {label}
            {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 rounded bg-rainbow" />}
          </Link>
        );
      })}
    </nav>
  );
}
