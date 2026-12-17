"use client";

import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, call } from "./client-api";

/**
 * Sessão iniciada no navegador. O token de acesso (15 min) só existe em memória; o refresh
 * token fica num cookie httpOnly que o JavaScript não lê. Cada área tem a sua sessão:
 * "customer" (site e conta), "backoffice" (/admin) e "staff" (/staff).
 */
export type Audience = "customer" | "backoffice" | "staff";
export type Role = "CUSTOMER" | "STAFF_DOOR" | "STAFF_BAR" | "BOX_OFFICE" | "MANAGER" | "ADMIN";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  cinemaId: string | null;
  post?: string;
  roomId?: string | null;
}

interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

type CallOptions = Parameters<typeof call>[1];

interface AuthState {
  audience: Audience;
  /** "loading" até se saber se há sessão (primeiro refresh). */
  status: "loading" | "anonymous" | "authenticated";
  user: SessionUser | null;
  /** Guarda a sessão devolvida por /auth/login, /auth/register, /auth/otp/verify ou /staff/login. */
  signIn: (session: SessionResponse) => void;
  signOut: () => Promise<void>;
  /** Como `call`, com o token; renova a sessão uma vez se a API responder 401. */
  api: <T>(path: string, options?: CallOptions) => Promise<T>;
  /** Token actual (para Socket.IO); pode estar expirado. */
  token: () => string | null;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ audience, children }: { audience: Audience; children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  const access = useRef<{ token: string; expiresAt: number } | null>(null);
  const refreshing = useRef<Promise<boolean> | null>(null);

  const apply = useCallback((s: SessionResponse | null) => {
    access.current = s ? { token: s.accessToken, expiresAt: Date.now() + (s.expiresIn - 30) * 1000 } : null;
    setUser(s?.user ?? null);
    setStatus(s ? "authenticated" : "anonymous");
  }, []);

  // Vários pedidos ao mesmo tempo partilham o mesmo refresh (o token é rotativo: só serve uma vez).
  const refresh = useCallback(() => {
    refreshing.current ??= call<SessionResponse>(`/auth/refresh?audience=${audience}`, { method: "POST" })
      .then((s) => {
        apply(s);
        return true;
      })
      .catch(() => {
        apply(null);
        return false;
      })
      .finally(() => {
        refreshing.current = null;
      });
    return refreshing.current;
  }, [apply, audience]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const api = useCallback(
    async <T,>(path: string, options: CallOptions = {}): Promise<T> => {
      if (!access.current || access.current.expiresAt < Date.now()) await refresh();
      try {
        return await call<T>(path, { ...options, token: access.current?.token });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401 || !(await refresh())) throw error;
        return call<T>(path, { ...options, token: access.current?.token });
      }
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await call(`/auth/logout?audience=${audience}`, { method: "POST" }).catch(() => undefined);
    apply(null);
  }, [apply, audience]);

  const value = useMemo<AuthState>(
    () => ({ audience, status, user, signIn: apply, signOut, api, token: () => access.current?.token ?? null }),
    [api, apply, audience, signOut, status, user],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth() {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth tem de estar dentro de <AuthProvider>.");
  return ctx;
}
