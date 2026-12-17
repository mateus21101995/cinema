import type { Metadata } from "next";
import { OrdersPage } from "@/components/admin/sales/orders";

export const metadata: Metadata = { title: "Vendas e bilhetes" };

export default function Page() {
  return <OrdersPage />;
}
