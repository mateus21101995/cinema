import type { Metadata } from "next";
import { Dashboard } from "@/components/admin/sales/dashboard";

export const metadata: Metadata = { title: "Painel" };

/** Painel do backoffice (cap. 2.8): receita, bilhetes, ocupação, canais, top filmes, métodos. */
export default function AdminHome() {
  return <Dashboard />;
}
