"use client";

import { useEffect } from "react";
import { forgetDevice, forgetSignedIn, rememberSignedIn } from "@/lib/account/device";
import { AuthProvider, useAuth } from "@/lib/auth";

/**
 * Sessão de cliente só onde é precisa (conta e checkout): o resto do site continua a ser
 * gerado no servidor. Uma página deve ter no máximo um destes, porque o refresh token é rotativo.
 */
export function CustomerAuth({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider audience="customer">
      <SignedInHint />
      {children}
    </AuthProvider>
  );
}

/** Mantém a marca usada pelo cabeçalho ("Entrar" ou "A minha conta"). */
function SignedInHint() {
  const { status, user } = useAuth();
  useEffect(() => {
    if (status === "authenticated" && user) rememberSignedIn(user.name.split(" ")[0]);
    // Sem internet não se sabe se a sessão terminou: os bilhetes guardados continuam disponíveis.
    else if (status === "anonymous" && navigator.onLine) forgetSignedIn();
  }, [status, user]);
  return null;
}

/** Termina a sessão e apaga deste dispositivo os dados da conta (bilhetes guardados incluídos). */
export function useSignOut() {
  const { signOut } = useAuth();
  return async () => {
    await signOut();
    forgetDevice();
  };
}
