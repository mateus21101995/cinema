import type { Metadata } from "next";
import { SessionsPage } from "@/components/admin/catalog/sessions-page";

export const metadata: Metadata = { title: "Sessões" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <SessionsPage />;
}
