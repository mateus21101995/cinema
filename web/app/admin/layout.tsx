import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/shell";
import { AuthProvider } from "@/lib/auth";

export const metadata: Metadata = { title: { default: "Backoffice", template: "%s · Backoffice Cinema" }, robots: { index: false } };

/** Backoffice (/admin): bilheteira, gestores e administradores (cap. 1.3, 3.5). */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider audience="backoffice">
      <AdminShell>{children}</AdminShell>
    </AuthProvider>
  );
}
