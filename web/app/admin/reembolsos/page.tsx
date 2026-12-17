import type { Metadata } from "next";
import { RefundsPage } from "@/components/admin/sales/refunds";

export const metadata: Metadata = { title: "Reembolsos" };

export default function Page() {
  return <RefundsPage />;
}
