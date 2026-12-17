"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth, type SessionUser } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { time } from "@/lib/format";
import { beep, unlock } from "@/lib/staff/sound";
import type { ScanView } from "@/lib/staff/types";
import { useAutoLogout, useMinute, useWakeLock } from "@/lib/staff/use-device";
import { forgetDevice, useDesk } from "@/lib/staff/use-desk";
import { CameraScanner } from "./camera-scanner";
import { ConflictsDialog } from "./conflicts-dialog";
import { PostDialog } from "./post-dialog";
import { ResultScreen, toneOf } from "./result-screen";
import { SessionsPanel } from "./sessions-panel";

const ROLE: Record<string, string> = { STAFF_DOOR: "Porteiro", STAFF_BAR: "Bar", MANAGER: "Gestor", ADMIN: "Administrador" };
const SAME_QR_PAUSE_MS = 4000;

interface Recent {
  at: number;
  view: ScanView;
}

/** Posto de trabalho: leitura, resultado, contadores, estado da ligação (cap. 11). */
export function Desk({ user, startedAt, offlineOnly = false, onActivity }: { user: SessionUser; startedAt: number | null; offlineOnly?: boolean; onActivity?: (at: number) => void }) {
  const { signOut } = useAuth();
  const desk = useDesk(user);
  const [result, setResult] = useState<ScanView | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<"post" | "conflicts" | null>(null);
  const [code, setCode] = useState("");
  const lastCamera = useRef({ text: "", at: 0 });
  const busy = useRef(false);
  const now = useMinute();

  const canAdmit = user.role !== "STAFF_BAR";
  const canDeliver = user.role !== "STAFF_DOOR";
  const manager = user.role === "MANAGER" || user.role === "ADMIN";
  // Um resultado à espera de confirmação não é substituído por outra leitura.
  const blocking = Boolean(result && result.result === "VALID" && (result.kind === "DOOR" ? canAdmit && result.items?.some((i) => !i.admittedAt) : canDeliver && result.snacks?.some((s) => !s.deliveredAt)));

  useWakeLock();

  const logout = useCallback(async () => {
    await desk.sync();
    await forgetDevice();
    await signOut();
  }, [desk, signOut]);
  useAutoLogout(startedAt, () => void logout(), onActivity);

  const submit = useCallback(
    async (input: { token?: string; code?: string }) => {
      if (busy.current || blocking) return;
      busy.current = true;
      setChecking(true);
      setError(null);
      try {
        const view = await desk.scan(input);
        setResult(view);
        setRecent((r) => [{ at: Date.now(), view }, ...r].slice(0, 8));
      } catch (err) {
        setError(messageOf(err));
        beep("error");
      } finally {
        busy.current = false;
        setChecking(false);
      }
    },
    [blocking, desk],
  );

  /** O QR tem o token "ZC1..."; um código escrito ou lido como texto vai como code. */
  const handleText = useCallback(
    (text: string, source: "camera" | "keyboard") => {
      const value = text.trim();
      if (!value) return;
      if (source === "camera") {
        const now = Date.now();
        const last = lastCamera.current;
        // O mesmo QR ainda em frente da câmara: não volta a ler.
        if (last.text === value && now - last.at < SAME_QR_PAUSE_MS) {
          last.at = now;
          return;
        }
        lastCamera.current = { text: value, at: now };
      }
      void submit(value.startsWith("ZC1.") ? { token: value } : { code: value });
    },
    [submit],
  );

  // Leitores USB/Bluetooth que escrevem como teclado e terminam com Enter (cap. 11.2).
  useEffect(() => {
    let buffer = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      const now = Date.now();
      if (now - last > 1000) buffer = "";
      last = now;
      if (e.key === "Enter") {
        if (buffer.length >= 6) {
          // Não deixa o Enter do leitor carregar no botão que estiver seleccionado.
          e.preventDefault();
          e.stopPropagation();
          handleText(buffer, "keyboard");
        }
        buffer = "";
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) buffer += e.key;
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [handleText]);

  const close = useCallback(() => setResult(null), []);

  const room = user.roomId ? desk.sessions.filter((s) => s.room.id === user.roomId) : desk.sessions;
  const kindLabel = desk.kind === "BAR" ? "Bar: snacks" : "Entrada na sala";

  return (
    <div className="flex min-h-dvh flex-1 flex-col" onPointerDown={unlock}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/60 px-4 py-2">
        <Image src="/logo.png" alt="Cinema" width={424} height={120} className="h-7 w-auto" preload />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-lg leading-tight font-bold">{user.post ?? "Posto"}</p>
          <p className="truncate text-xs text-muted">
            {user.name} · {ROLE[user.role] ?? user.role} · {kindLabel}
          </p>
        </div>
        <Connection online={desk.online && !offlineOnly} pending={desk.pending} packAt={desk.pack?.generatedAt ?? null} />
        <div className="relative">
          <button className="btn min-h-14 px-4" aria-expanded={menu} aria-controls="staff-menu" onClick={() => setMenu(!menu)}>
            Menu
          </button>
          {menu && (
            <div id="staff-menu" className="panel absolute right-0 z-40 mt-2 grid w-64 gap-1 p-2 shadow-2xl">
              {!offlineOnly && user.role !== "STAFF_BAR" && (
                <MenuItem onClick={() => setDialog("post")} close={() => setMenu(false)}>
                  Mudar de posto
                </MenuItem>
              )}
              <MenuItem onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)} close={() => setMenu(false)}>
                Ecrã inteiro
              </MenuItem>
              <MenuItem onClick={() => void Promise.all([desk.sync(), desk.refreshPack()])} close={() => setMenu(false)}>
                Sincronizar agora
              </MenuItem>
              {manager && !offlineOnly && (
                <MenuItem onClick={() => setDialog("conflicts")} close={() => setMenu(false)}>
                  Conflitos sem internet
                </MenuItem>
              )}
              <MenuItem onClick={() => void logout()} close={() => setMenu(false)} danger>
                Sair
              </MenuItem>
            </div>
          )}
        </div>
      </header>

      {desk.notice && (
        <p role="status" className="flex items-center gap-3 bg-warn px-4 py-2 font-semibold text-ink">
          <span className="flex-1">{desk.notice}</span>
          <button className="btn min-h-10 border-black/20 text-ink" onClick={desk.clearNotice}>
            OK
          </button>
        </p>
      )}

      <main className="grid flex-1 gap-4 p-4 md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section aria-label="Leitura" className="space-y-4">
          <CameraScanner paused={Boolean(result) || checking || dialog !== null} onCode={(t) => handleText(t, "camera")} />
          <form
            className="panel flex flex-wrap items-end gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!code.trim()) return;
              void submit(code.trim().startsWith("ZC1.") ? { token: code.trim() } : { code: code.trim() });
              setCode("");
            }}
          >
            <label className="min-w-0 flex-1 text-sm text-muted">
              Código do bilhete
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ZC-4B7K2M"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="field mt-1 min-h-14 font-mono text-xl tracking-widest uppercase"
              />
            </label>
            <button disabled={checking} className="btn btn-primary min-h-14 px-6 text-base">
              {checking ? "A verificar…" : "Verificar"}
            </button>
            <p className="w-full text-xs text-muted">Leitor USB ou Bluetooth: basta ler, sem tocar no campo.</p>
          </form>
          {error && (
            <p role="alert" className="rounded-xl bg-danger/20 px-3 py-2 text-red-200">
              {error}
            </p>
          )}
        </section>

        <aside className="space-y-4">
          <SessionsPanel sessions={room} now={now} roomPost={Boolean(user.roomId)} />
          <section className="panel p-4" aria-labelledby="recent">
            <h2 id="recent" className="text-base">
              Últimas leituras
            </h2>
            {recent.length ? (
              <ul className="mt-2 divide-y divide-line/60">
                {recent.map((r) => (
                  <li key={r.at} className="flex items-center gap-3 py-2 text-sm">
                    <span aria-hidden className={`size-3 shrink-0 rounded-full ${{ ok: "bg-ok", warn: "bg-warn", error: "bg-danger" }[toneOf(r.view.result)]}`} />
                    <span className="w-12 shrink-0 text-muted tabular-nums">{time(new Date(r.at).toISOString())}</span>
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{r.view.title}</span>
                      {r.view.detail ? <span className="block truncate text-muted">{r.view.detail}</span> : null}
                    </span>
                    {r.view.order?.code && <span className="font-mono text-xs text-muted">{r.view.order.code}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">Ainda sem leituras neste posto.</p>
            )}
          </section>
        </aside>
      </main>

      {result && (
        <ResultScreen
          key={`${result.scanId ?? ""}${recent[0]?.at ?? 0}`}
          view={result}
          canAdmit={canAdmit}
          canDeliver={canDeliver}
          onAdmit={(ids) => desk.admit(result, ids)}
          onDeliver={(ids) => desk.deliver(result, ids)}
          onClose={close}
        />
      )}
      {dialog === "post" && <PostDialog request={desk.request} onClose={() => setDialog(null)} />}
      {dialog === "conflicts" && <ConflictsDialog request={desk.request} onClose={() => setDialog(null)} />}
    </div>
  );
}

function MenuItem({ children, onClick, close, danger }: { children: React.ReactNode; onClick: () => void; close: () => void; danger?: boolean }) {
  return (
    <button
      className={`min-h-14 rounded-xl px-3 text-left font-semibold hover:bg-white/10 ${danger ? "text-red-300" : ""}`}
      onClick={() => {
        close();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

function Connection({ online, pending, packAt }: { online: boolean; pending: number; packAt: string | null }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 text-sm">
      <span className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 font-semibold ${online ? "bg-ok/15 text-ok" : "bg-danger/25 text-red-200"}`}>
        <span aria-hidden className={`size-2.5 rounded-full ${online ? "bg-ok" : "bg-danger"}`} />
        {online ? "Online" : "Sem ligação"}
      </span>
      {pending > 0 && (
        <span className="inline-flex min-h-9 items-center rounded-lg bg-warn/20 px-3 font-semibold text-warn">
          {pending} por sincronizar
        </span>
      )}
      {!online && (
        <span className="text-xs text-muted">{packAt ? `Lista do dia de ${time(packAt)}` : "Sem lista do dia"}</span>
      )}
    </div>
  );
}
