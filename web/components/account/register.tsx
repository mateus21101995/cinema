"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { useAuth, type SessionUser } from "@/lib/auth";

/** Registo em 2 passos (cap. 3.3): o email recebe um código que prova que é do cliente. */
export function Register() {
  const router = useRouter();
  const { status, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (status === "authenticated" && step === 1) router.replace("/conta");
  }, [router, status, step]);

  async function sendCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await call("/auth/register/start", { body: { email } });
      setStep(2);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "VALIDATION_ERROR" ? "Este email não parece válido." : messageOf(e));
    } finally {
      setPending(false);
    }
  }

  async function register(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    if (form.get("password") !== form.get("confirm")) return setError("As palavras-passe não coincidem.");
    setPending(true);
    try {
      const session = await call<{ accessToken: string; expiresIn: number; user: SessionUser }>("/auth/register", {
        body: {
          email,
          code: form.get("code"),
          name: form.get("name"),
          phone: form.get("phone"),
          password: form.get("password"),
        },
      });
      signIn(session);
      router.replace("/conta?nova=1");
    } catch (e) {
      if (e instanceof ApiError && e.code === "VALIDATION_ERROR") {
        setError("Confirma os dados: o telemóvel tem de ser angolano (9 dígitos, a começar por 9) e a palavra-passe ter pelo menos 8 caracteres.");
      } else setError(messageOf(e));
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-3xl">Criar conta</h1>
      <p className="mt-1 text-muted">Guarda os bilhetes no telemóvel, troca de sessão e ganha pontos Cinema Fã.</p>
      <ol className="mt-6 flex gap-2 text-sm" aria-label="Passos">
        {["Email", "Código e dados"].map((label, i) => (
          <li key={label} aria-current={step === i + 1 ? "step" : undefined} className={`flex items-center gap-2 ${step === i + 1 ? "font-semibold" : "text-muted"}`}>
            <span className={`grid size-6 place-items-center rounded-full text-xs font-bold ${step > i + 1 ? "bg-ok text-ink" : step === i + 1 ? "bg-zap text-ink" : "border border-line"}`}>
              {step > i + 1 ? "✓" : i + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      <div className="panel mt-4 p-6">
        {step === 1 ? (
          <form onSubmit={sendCode} className="space-y-4">
            <label className="block text-sm text-muted">
              Email
              <input
                type="email"
                required
                maxLength={200}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field mt-1"
              />
            </label>
            <p className="text-xs text-muted">Enviamos um código de confirmação para este email.</p>
            <button disabled={pending} className="btn btn-primary w-full">
              {pending ? "A enviar…" : "Enviar código"}
            </button>
          </form>
        ) : (
          <form onSubmit={register} className="space-y-4">
            <p className="rounded-xl bg-zap/10 px-3 py-2 text-sm text-sky-200" role="status">
              Enviámos um código para <strong>{email}</strong>. É válido durante 10 minutos.
            </p>
            <label className="block text-sm text-muted">
              Código de 6 dígitos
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
            <label className="block text-sm text-muted">
              Nome
              <input name="name" required minLength={2} maxLength={100} autoComplete="name" className="field mt-1" />
            </label>
            <label className="block text-sm text-muted">
              Telemóvel
              <input name="phone" type="tel" required autoComplete="tel" placeholder="9XX XXX XXX" className="field mt-1" />
            </label>
            <label className="block text-sm text-muted">
              Palavra-passe <span className="text-xs">(mínimo 8 caracteres)</span>
              <input name="password" type="password" required minLength={8} maxLength={200} autoComplete="new-password" className="field mt-1" />
            </label>
            <label className="block text-sm text-muted">
              Repete a palavra-passe
              <input name="confirm" type="password" required minLength={8} maxLength={200} autoComplete="new-password" className="field mt-1" />
            </label>
            <p className="text-xs text-muted">
              Ao criar conta aceitas os{" "}
              <a href="/termos" target="_blank" rel="noopener" className="text-zap underline">
                termos e condições
              </a>{" "}
              e a{" "}
              <a href="/privacidade" target="_blank" rel="noopener" className="text-zap underline">
                política de privacidade
              </a>
              . As compras que fizeste como convidado com este email passam para a tua conta.
            </p>
            <button disabled={pending} className="btn btn-primary w-full">
              {pending ? "A criar…" : "Criar conta"}
            </button>
            <button type="button" onClick={() => setStep(1)} className="w-full text-sm text-muted underline hover:text-white">
              Usar outro email
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
      </div>
      <p className="mt-6 text-center text-sm text-muted">
        Já tens conta?{" "}
        <Link href="/conta/entrar" className="font-semibold text-zap underline">
          Entrar
        </Link>
      </p>
    </div>
  );
}
