import type { Metadata } from "next";
import { SettingsPage } from "@/components/admin/catalog/settings-page";

export const metadata: Metadata = { title: "Configurações" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <SettingsPage />;
}
