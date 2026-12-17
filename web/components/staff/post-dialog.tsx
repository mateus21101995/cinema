"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth, type SessionUser } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";

type Request = <T>(path: string, options?: { method?: "GET" | "POST"; body?: unknown }) => Promise<T>;

/** Janela simples: fecha com Escape ou no botão; o foco começa no primeiro botão. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button, [href], input")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4" onClick={onClose}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        className="panel max-h-[90dvh] w-full max-w-2xl overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="dialog-title" className="text-xl">
            {title}
          </h2>
          <button className="btn min-h-14 px-4" onClick={onClose}>
            Fechar
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

/** Mudar de posto ("Entrada Sala 3", "Bar") sem voltar a pedir o PIN. */
export function PostDialog({ request, onClose }: { request: Request; onClose: () => void }) {
  const { signIn, user } = useAuth();
  const [rooms, setRooms] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request<{ id: string; name: string }[]>("/staff/rooms")
      .then(setRooms)
      .catch((e: unknown) => setError(messageOf(e)));
  }, [request]);

  async function choose(post: string, roomId: string | null) {
    setBusy(true);
    setError(null);
    try {
      signIn(await request<{ accessToken: string; expiresIn: number; user: SessionUser }>("/auth/staff/post", { body: { post, roomId } }));
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Mudar de posto" onClose={onClose}>
      {!rooms && !error && <p className="text-muted">A carregar as salas…</p>}
      {rooms && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {user?.role !== "STAFF_BAR" &&
            rooms.map((r) => (
              <button key={r.id} disabled={busy} aria-pressed={user?.roomId === r.id} onClick={() => void choose(`Entrada ${r.name}`, r.id)} className={`btn min-h-14 text-base ${user?.roomId === r.id ? "border-zap text-zap" : ""}`}>
                Entrada {r.name}
              </button>
            ))}
          {user?.role !== "STAFF_BAR" && (
            <button disabled={busy} onClick={() => void choose("Entrada geral", null)} className="btn min-h-14 text-base">
              Entrada geral
            </button>
          )}
          {user?.role !== "STAFF_DOOR" && (
            <button disabled={busy} onClick={() => void choose("Bar", null)} className="btn min-h-14 text-base">
              Bar
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-red-200">
          {error}
        </p>
      )}
    </Dialog>
  );
}
