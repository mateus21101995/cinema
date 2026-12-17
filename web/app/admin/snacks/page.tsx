import type { Metadata } from "next";
import { SnacksPage } from "@/components/admin/catalog/snacks-page";

export const metadata: Metadata = { title: "Bar e snacks" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <SnacksPage />;
}
