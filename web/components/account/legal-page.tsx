import { connection } from "next/server";
import { api } from "@/lib/server-api";
import { Markdown } from "./markdown";

interface LegalTexts {
  version: string;
  terms: string;
  privacy: string;
}

/** Termos e condições ou política de privacidade, como estão na configuração (GET /legal). */
export async function LegalText({ which }: { which: "terms" | "privacy" }) {
  await connection();
  const texts = await api<LegalTexts>("/legal");
  return (
    <article className="panel p-6 sm:p-8">
      <Markdown text={texts[which]} />
      <p className="mt-8 border-t border-line pt-4 text-xs text-muted">Versão {texts.version}</p>
    </article>
  );
}
