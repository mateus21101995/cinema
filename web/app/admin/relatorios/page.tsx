import type { Metadata } from "next";
import { ReportsPage } from "@/components/admin/sales/reports";

export const metadata: Metadata = { title: "Relatórios" };

export default function Page() {
  return <ReportsPage />;
}
