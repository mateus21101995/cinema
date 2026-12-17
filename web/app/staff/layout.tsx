import type { Metadata, Viewport } from "next";
import { AuthProvider } from "@/lib/auth";

export const metadata: Metadata = {
  title: { default: "Validação", template: "%s · Validação Cinema" },
  description: "Painel de validação de bilhetes do Cinema.",
  // PWA própria do /staff (cap. 11): abre em ecrã inteiro, com âmbito /staff.
  manifest: "/staff.webmanifest",
  appleWebApp: { capable: true, title: "Validação", statusBarStyle: "black-translucent" },
  robots: { index: false },
};

export const viewport: Viewport = { themeColor: "#060a12", colorScheme: "dark", width: "device-width", initialScale: 1, viewportFit: "cover" };

/** Painel /staff: porteiros e bar, em tablets e telemóveis (cap. 3.4, 11). */
export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <AuthProvider audience="staff">{children}</AuthProvider>;
}
