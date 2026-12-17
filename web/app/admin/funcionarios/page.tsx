import type { Metadata } from "next";
import { StaffPage } from "@/components/admin/sales/staff";

export const metadata: Metadata = { title: "Funcionários" };

export default function Page() {
  return <StaffPage />;
}
