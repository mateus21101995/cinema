"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { forgetDevice } from "@/lib/account/device";
import type { Profile } from "@/lib/account/types";
import { useAuth } from "@/lib/auth";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { kz } from "@/lib/format";
import type { Cinema } from "@/lib/types";
import { Loading } from "../badges";

type Message = { ok: boolean; text: string } | null;

/** Dados pessoais, preferências, palavra-passe e eliminação da conta (cap. 3.3, RN-82). */
export function ProfileForms() {
  const { api } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cinemas, setCinemas] = useState<Cinema[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Profile>("/me")
      .then(setProfile)
      .catch((e) => setError(messageOf(e)));
    call<Cinema[]>("/cinemas")
      .then(setCinemas)
      .catch(() => setCinemas([]));
  }, [api]);

  if (error) return <p className="panel p-6 text-muted">{error}</p>;
  if (!profile) return <Loading />;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Details profile={profile} cinemas={cinemas} onSaved={setProfile} />
      <div className="space-y-6">
        <Password />
        <DeleteAccount profile={profile} />
      </div>
    </div>
  );
}

function Details({ profile, cinemas, onSaved }: { profile: Profile; cinemas: Cinema[]; onSaved: (p: Profile) => void }) {
  const { api } = useAuth();
  const [message, setMessage] = useState<Message>(null);
  const [pending, setPending] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage(null);
    try {
      const saved = await api<Profile>("/me", {
        method: "PATCH",
        body: {
          name: form.get("name"),
          phone: form.get("phone"),
          favoriteCinemaId: form.get("favoriteCinemaId") || null,
          notifyEmail: form.get("notifyEmail") === "on",
          notifySms: form.get("notifySms") === "on",
        },
      });
      onSaved(saved);
      setMessage({ ok: true, text: "Dados guardados." });
    } catch (e) {
      setMessage({
        ok: false,
        text: e instanceof ApiError && e.code === "VALIDATION_ERROR" ? "Confirma o nome e o telemóvel (angolano, 9 dígitos, a começar por 9)." : messageOf(e),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} className="panel space-y-4 p-5">
      <h2 className="text-lg">Dados pessoais e preferências</h2>
      <label className="block text-sm text-muted">
        Nome
        <input name="name" required minLength={2} maxLength={100} defaultValue={profile.name} autoComplete="name" className="field mt-1" />
      </label>
      <label className="block text-sm text-muted">
        Email <span className="text-xs">(identifica a conta; não pode ser mudado)</span>
        <input value={profile.email} readOnly className="field mt-1 opacity-70" />
      </label>
      <label className="block text-sm text-muted">
        Telemóvel <span className="text-xs">(para o bilhete por SMS e a entrada com código)</span>
        <input name="phone" type="tel" required defaultValue={profile.phone?.replace(/^\+244/, "") ?? ""} autoComplete="tel" className="field mt-1" />
      </label>
      <label className="block text-sm text-muted">
        Cinema favorito
        <select name="favoriteCinemaId" defaultValue={profile.favoriteCinemaId ?? ""} className="field mt-1">
          <option value="">Nenhum</option>
          {cinemas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm text-muted">Notificações</legend>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" name="notifyEmail" defaultChecked={profile.notifyEmail} className="size-5 accent-zap" />
          Lembretes e novidades por email
        </label>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" name="notifySms" defaultChecked={profile.notifySms} className="size-5 accent-zap" />
          Bilhete e avisos por SMS
        </label>
        <p className="text-xs text-muted">O bilhete e os avisos importantes (pagamentos, cancelamentos) vão sempre por email.</p>
      </fieldset>
      <Feedback message={message} />
      <button disabled={pending} className="btn btn-primary">
        {pending ? "A guardar…" : "Guardar"}
      </button>
    </form>
  );
}

function Password() {
  const { api } = useAuth();
  const [message, setMessage] = useState<Message>(null);
  const [pending, setPending] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setMessage(null);
    if (form.get("password") !== form.get("confirm")) return setMessage({ ok: false, text: "As palavras-passe novas não coincidem." });
    setPending(true);
    try {
      await api("/me/password", { body: { current: form.get("current"), password: form.get("password") } });
      formElement.reset();
      setMessage({ ok: true, text: "Palavra-passe alterada." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError && e.code === "VALIDATION_ERROR" ? "A nova palavra-passe tem de ter pelo menos 8 caracteres." : messageOf(e) });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} className="panel space-y-4 p-5">
      <h2 className="text-lg">Palavra-passe</h2>
      <label className="block text-sm text-muted">
        Palavra-passe actual
        <input name="current" type="password" required autoComplete="current-password" maxLength={200} className="field mt-1" />
      </label>
      <label className="block text-sm text-muted">
        Nova palavra-passe <span className="text-xs">(mínimo 8 caracteres)</span>
        <input name="password" type="password" required minLength={8} maxLength={200} autoComplete="new-password" className="field mt-1" />
      </label>
      <label className="block text-sm text-muted">
        Repete a nova palavra-passe
        <input name="confirm" type="password" required minLength={8} maxLength={200} autoComplete="new-password" className="field mt-1" />
      </label>
      <Feedback message={message} />
      <button disabled={pending} className="btn">
        {pending ? "A alterar…" : "Alterar palavra-passe"}
      </button>
    </form>
  );
}

function DeleteAccount({ profile }: { profile: Profile }) {
  const { api, signOut } = useAuth();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function remove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api("/me", { method: "DELETE", body: { password: form.get("password") } });
      forgetDevice();
      await signOut();
      router.replace("/?conta=eliminada");
    } catch (e) {
      setError(messageOf(e));
      setPending(false);
    }
  }

  return (
    <section className="panel border-danger/40 p-5">
      <h2 className="text-lg">Eliminar conta</h2>
      <p className="mt-2 text-sm text-muted">
        Os teus dados pessoais são apagados (anonimizados). Os registos das compras mantêm-se, sem o teu nome, email nem telemóvel,
        porque a lei fiscal obriga a guardá-los.
      </p>
      <button type="button" className="btn mt-4 text-red-200" onClick={() => dialog.current?.showModal()}>
        Eliminar a minha conta
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="delete-title"
        className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-line bg-card p-6 text-slate-100 backdrop:bg-black/70"
      >
        <form onSubmit={remove}>
          <h2 id="delete-title" className="text-xl">
            Eliminar a conta de {profile.email}?
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-300">
            {profile.points > 0 && <li>Perdes os teus {profile.points} pontos Cinema Fã.</li>}
            {profile.credit > 0 && <li>Perdes o crédito de {kz(profile.credit)}.</li>}
            <li>Deixas de ver &quot;Os meus bilhetes&quot;. Bilhetes já comprados continuam válidos com o QR code que tens.</li>
            <li>Esta acção não pode ser desfeita.</li>
          </ul>
          <label className="mt-4 block text-sm text-muted">
            Confirma com a tua palavra-passe
            <input name="password" type="password" required autoComplete="current-password" className="field mt-1" />
          </label>
          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
              {error}
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn" onClick={() => dialog.current?.close()} disabled={pending}>
              Voltar
            </button>
            <button disabled={pending} className="btn border-transparent bg-danger text-white hover:brightness-110">
              {pending ? "A eliminar…" : "Eliminar definitivamente"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

const Feedback = ({ message }: { message: Message }) =>
  message && (
    <p role={message.ok ? "status" : "alert"} className={`rounded-xl px-3 py-2 text-sm ${message.ok ? "bg-ok/15 text-green-200" : "bg-danger/20 text-red-200"}`}>
      {message.text}
    </p>
  );
