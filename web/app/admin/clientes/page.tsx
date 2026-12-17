import type { Metadata } from "next";
import { CustomersPage } from "@/components/admin/sales/customers";

export const metadata: Metadata = { title: "Clientes e Cinema Fã" };

export default function Page() {
  return <CustomersPage />;
}
