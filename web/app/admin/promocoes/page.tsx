import type { Metadata } from "next";
import { PromotionsPage } from "@/components/admin/catalog/promotions-page";

export const metadata: Metadata = { title: "Promoções" };
// O AdminShell só mostra a página depois de entrar (sessão no navegador): não há navegação instantânea a validar.
export const instant = false;

export default function Page() {
  return <PromotionsPage />;
}
