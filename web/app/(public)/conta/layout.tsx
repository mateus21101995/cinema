import type { Metadata } from "next";
import { CustomerAuth } from "@/components/account/customer-auth";

export const metadata: Metadata = { title: { default: "A minha conta", template: "%s · Cinema" }, robots: { index: false } };

/** Só a área de conta tem a sessão de cliente no navegador; o resto do site continua a ser gerado no servidor. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-8 sm:pt-10">
      <CustomerAuth>{children}</CustomerAuth>
    </div>
  );
}
