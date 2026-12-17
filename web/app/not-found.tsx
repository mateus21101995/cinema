import Link from "next/link";
import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <Logo />
      <h1 className="text-2xl">Página não encontrada</h1>
      <p className="text-muted">O filme ou a sessão pode já não estar em exibição.</p>
      <Link href="/filmes" className="btn btn-primary">
        Ver filmes em exibição
      </Link>
    </main>
  );
}
