import type { Metadata } from "next";
import { Suspense } from "react";
import { LegalText } from "@/components/account/legal-page";
import { Loading } from "@/components/badges";

export const metadata: Metadata = { title: "Termos e condições" };

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-10">
      <Suspense fallback={<Loading />}>
        <LegalText which="terms" />
      </Suspense>
    </div>
  );
}
