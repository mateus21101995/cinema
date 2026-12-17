"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { useAuth, type SessionUser } from "@/lib/auth";

interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

/** Para onde ir depois de entrar: ?next=/conta/... (só caminhos do próprio site). */
export function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/conta";
}

export function SignIn() {
  const router = useRouter();
  const { status, signIn } = useAuth();
  const [mode, setMode] = useState<"password" | "sms">("password");
  const [phone, setPhone] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (status === "authenticated") router.replace(nextPath());
  }, [router, status]);

  async function run(action: () => Promise<void>) {
    setError(null);
    setInfo(null);
    setPending(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError && e.code === "VALIDATION_ERROR" ? "Confirma os dados que escreveste." : messageOf(e));
    } finally {
      setPending(false);
    }
  }

  const finish = (session: SessionResponse) => {
    signIn(session);
    router.replace(nextPath());
  };

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl">Entrar</h1>
      <p className="mt-1 text-muted">Os teus bilhetes, trocas e pontos Cinema Fã num só sítio.</p>

      <div role="tablist" aria-label="Como queres entrar" className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-line p-1">
        {(
          [
            ["password", "Email e palavra-passe"],
            ["sms", "Código por SMS"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => {
              setMode(value);
              setError(null);
              setInfo(null);
            }}
            className={`min-h-10 rounded-lg text-sm font-semibold transition ${mode === value ? "bg-zap text-ink" : "text-muted hover:text-white"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="panel mt-4 p-6">
        {mode === "password" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void run(async () =>
                finish(
                  await call<SessionResponse>("/auth/login?audience=customer", {
                    body: { email: form.get("email"), password: form.get("password") },
                  }),
                ),
              );
            }}
            className="space-y-4"
          >
            <label className="block text-sm text-muted">
              Email
              <input name="email" type="email" required autoComplete="email" maxLength={200} className="field mt-1" />
            </label>
            <label className="block text-sm text-muted">
              Palavra-passe
              <input name="password" type="password" required autoComplete="current-password" maxLength={200} className="field mt-1" />
            </label>
            <button disabled={pending} className="btn btn-primary w-full">
              {pending ? "A entrar…" : "Entrar"}
            </button>
          </form>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              if (!codeSent) {
                void run(async () => {
                  await call("/auth/otp", { body: { phone } });
                  setCodeSent(true);
                  setInfo("Se este telemóvel tiver conta, recebes um código de 6 dígitos dentro de momentos.");
                });
              } else {
                void run(async () =>
                  finish(await call<SessionResponse>("/auth/otp/verify", { body: { phone, code: form.get("code") } })),
                );
              }
            }}
            className="space-y-4"
          >
            <label className="block text-sm text-muted">
              Telemóvel
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                readOnly={codeSent}
                autoComplete="tel"
                placeholder="9XX XXX XXX"
                className="field mt-1"
              />
            </label>
            {codeSent && (
              <label className="block text-sm text-muted">
                Código recebido por SMS
                <input
                  name="code"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  title="6 algarismos"
                  className="field mt-1 tracking-[0.4em]"
                />
              </label>
            )}
            <button disabled={pending} className="btn btn-primary w-full">
              {pending ? "Um momento…" : codeSent ? "Entrar" : "Enviar código"}
            </button>
            {codeSent && (
              <button
                type="button"
                className="w-full text-sm text-muted underline hover:text-white"
                onClick={() => {
                  setCodeSent(false);
                  setInfo(null);
                }}
              >
                Mudar de telemóvel ou pedir outro código
              </button>
            )}
          </form>
        )}
        {info && (
          <p role="status" className="mt-4 rounded-xl bg-zap/10 px-3 py-2 text-sm text-sky-200">
            {info}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
      </div>

      <p className="mt-6 text-center text-sm text-muted">
        Ainda não tens conta?{" "}
        <Link href="/conta/registar" className="font-semibold text-zap underline">
          Criar conta
        </Link>
      </p>
    </div>
  );
}
