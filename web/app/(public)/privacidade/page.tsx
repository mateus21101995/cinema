import type { Metadata } from "next";
import { Suspense } from "react";
import { LegalText } from "@/components/account/legal-page";
import { Loading } from "@/components/badges";

export const metadata: Metadata = { title: "Política de privacidade" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-10">
      <Suspense fallback={<Loading />}>
        <LegalText which="privacy" />
      </Suspense>
    </div>
  );
}
