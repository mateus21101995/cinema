import type { Metadata } from "next";
import { CinemasPage } from "@/components/admin/catalog/cinemas-page";

export const metadata: Metadata = { title: "Cinemas e salas" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <CinemasPage />;
}
