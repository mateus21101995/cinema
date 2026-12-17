import type { Metadata } from "next";
import { AuditPage } from "@/components/admin/sales/audit";

export const metadata: Metadata = { title: "Auditoria" };

export default function Page() {
  return <AuditPage />;
}
