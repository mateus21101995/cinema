import type { Metadata } from "next";
import { MoviesPage } from "@/components/admin/catalog/movies-page";

export const metadata: Metadata = { title: "Filmes" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <MoviesPage />;
}
