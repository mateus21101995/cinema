"use client";

import Image from "next/image";
import { useState } from "react";
import { useAuth, type SessionUser } from "@/lib/auth";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { unlock } from "@/lib/staff/sound";

interface Session {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

interface Room {
  id: string;
  name: string;
}

/** Entrada do funcionário: email + PIN de 6 dígitos + posto (cap. 3.4). */
export function StaffLogin() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [kind, setKind] = useState<"door" | "bar">("door");
  const [cinemas, setCinemas] = useState<Room[] | null>(null);
  const [rooms, setRooms] = useState<{ session: Session; list: Room[] } | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    unlock(); // o som só toca depois de um toque no ecrã
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const session = await call<Session>("/staff/login", {
        body: {
          email: form.get("email"),
          pin: form.get("pin"),
          post: kind === "bar" ? "Bar" : "Entrada",
          cinemaId: form.get("cinemaId") || undefined,
        },
      });
      if (kind === "bar" || session.user.role === "STAFF_BAR") {
        signIn(session.user.post === "Bar" ? session : await changePost(session, "Bar", null));
        return;
      }
      // Porta: escolher a sala (opcional) antes de começar.
      const list = await call<Room[]>("/staff/rooms", { token: session.accessToken });
      setRooms({ session, list });
    } catch (err) {
      if (err instanceof ApiError && err.code === "CINEMA_REQUIRED") {
        setCinemas(await call<Room[]>("/cinemas").catch(() => []));
        setError("Escolhe o cinema deste posto.");
      } else {
        setError(err instanceof ApiError && err.code === "VALIDATION_ERROR" ? "Indica o email e o PIN de 6 dígitos." : messageOf(err));
      }
    } finally {
      setPending(false);
    }
  }

  async function choose(room: Room | null) {
    if (!rooms) return;
    setPending(true);
    setError(null);
    try {
      signIn(room ? await changePost(rooms.session, `Entrada ${room.name}`, room.id) : await changePost(rooms.session, "Entrada geral", null));
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  }

  if (rooms) {
    return (
      <main className="grid flex-1 place-items-center p-4">
        <section className="panel w-full max-w-lg p-6" aria-labelledby="posto">
          <h1 id="posto" className="text-xl">
            Olá, {rooms.session.user.name.split(" ")[0]}. Qual é o teu posto?
          </h1>
          <p className="mt-1 text-sm text-muted">Num posto de uma sala, os bilhetes de outras salas dão o aviso “Sala errada”.</p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            {rooms.list.map((r) => (
              <button key={r.id} disabled={pending} onClick={() => void choose(r)} className="btn min-h-14 text-base">
                Entrada {r.name}
              </button>
            ))}
            <button disabled={pending} onClick={() => void choose(null)} className="btn btn-primary col-span-2 min-h-14 text-base">
              Entrada geral (todas as salas)
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
              {error}
            </p>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="grid flex-1 place-items-center p-4">
      <form onSubmit={submit} className="panel w-full max-w-sm p-6">
        <Image src="/logo.png" alt="Cinema" width={424} height={120} className="mx-auto h-10 w-auto" preload />
        <h1 className="mt-4 text-center text-xl">Validação de bilhetes</h1>
        <label className="mt-6 block text-sm text-muted">
          Email
          <input name="email" type="email" required autoComplete="username" className="field mt-1 min-h-14" />
        </label>
        <label className="mt-4 block text-sm text-muted">
          PIN
          <input
            name="pin"
            type="password"
            required
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            autoComplete="current-password"
            title="6 dígitos"
            className="field mt-1 min-h-14 text-center text-2xl tracking-[0.5em]"
          />
        </label>
        <fieldset className="mt-4">
          <legend className="text-sm text-muted">Posto</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(
              [
                ["door", "Entrada"],
                ["bar", "Bar"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={`btn min-h-14 text-base ${kind === value ? "border-zap bg-zap/15 text-zap" : ""}`}
              >
                <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {cinemas && (
          <label className="mt-4 block text-sm text-muted">
            Cinema
            <select name="cinemaId" required className="field mt-1 min-h-14">
              {cinemas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
        <button disabled={pending} className="btn btn-primary mt-6 min-h-14 w-full text-base">
          {pending ? "A entrar…" : "Entrar"}
        </button>
        <p className="mt-4 text-center text-xs text-muted">A sessão termina após 30 min sem uso ou 8 horas.</p>
      </form>
    </main>
  );
}

/** Muda o posto da sessão de trabalho sem voltar a pedir o PIN. */
export function changePost(session: { accessToken: string }, post: string, roomId: string | null) {
  return call<Session>("/auth/staff/post", { body: { post, roomId }, token: session.accessToken });
}
