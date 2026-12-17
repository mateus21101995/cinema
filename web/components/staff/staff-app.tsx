"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth, type SessionUser } from "@/lib/auth";
import { IDLE_MS, MAX_SESSION_MS, useBrowserOnline, useMinute } from "@/lib/staff/use-device";
import { load, remove, save } from "@/lib/staff/vault";
import { Loading } from "../badges";
import { Desk } from "./desk";
import { StaffLogin } from "./staff-login";

/** Última sessão de trabalho neste dispositivo, para abrir sem rede (RN-58). Cifrada no cofre. */
interface Snapshot {
  user: SessionUser;
  startedAt: number;
  lastActive: number;
}

const valid = (s: Snapshot | null, now: number) => s && now - s.startedAt < MAX_SESSION_MS && now - s.lastActive < IDLE_MS;

export function StaffApp() {
  const { status, user } = useAuth();
  const online = useBrowserOnline();
  const minute = useMinute();
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const enteredOffline = useRef(false);

  // Service worker com âmbito /staff: o painel abre mesmo sem rede (cap. 11).
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/staff-sw.js", { scope: "/staff" }).catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    void load<Snapshot>("session").then((s) => alive && setSnapshot(s));
    return () => {
      alive = false;
    };
  }, []);

  // Sessão iniciada: guarda (ou continua) o registo local; a contagem das 8 horas começa na entrada.
  useEffect(() => {
    if (status !== "authenticated" || !user || snapshot === undefined) return;
    const now = Date.now();
    const same = snapshot && snapshot.user.id === user.id && valid(snapshot, now);
    const next: Snapshot = { user, startedAt: same ? snapshot.startedAt : now, lastActive: now };
    void save("session", next);
    if (!same || snapshot.user.post !== user.post || snapshot.user.roomId !== user.roomId) {
      const timer = window.setTimeout(() => setSnapshot(next), 0);
      return () => window.clearTimeout(timer);
    }
  }, [snapshot, status, user]);

  useEffect(() => {
    if (status === "anonymous" && online && snapshot && !enteredOffline.current) {
      void remove("session");
    }
  }, [online, snapshot, status]);

  const activity = useCallback(
    (at: number) => {
      if (snapshot) void save("session", { ...snapshot, lastActive: at });
    },
    [snapshot],
  );

  // Aberto sem rede com uma sessão recente: trabalha com a lista do dia; com rede, recarrega.
  const offlineUser = status === "anonymous" && !online && snapshot && valid(snapshot, minute) ? snapshot.user : null;
  useEffect(() => {
    if (offlineUser) enteredOffline.current = true;
    else if (online && enteredOffline.current) window.location.reload();
  }, [offlineUser, online]);

  if (status === "loading" || snapshot === undefined) return <Loading className="m-4 h-[80dvh]" />;
  if (status === "authenticated" && user) {
    return <Desk key={`${user.id}:${user.post}:${user.roomId}`} user={user} startedAt={snapshot?.user.id === user.id ? snapshot.startedAt : null} onActivity={activity} />;
  }
  if (offlineUser) {
    return (
      <div className="flex flex-1 flex-col">
        <p role="status" className="bg-warn px-4 py-2 text-center font-semibold text-ink">
          Sem ligação: a trabalhar com a lista do dia. A sessão é confirmada quando a ligação voltar.
        </p>
        <Desk user={offlineUser} startedAt={snapshot!.startedAt} offlineOnly onActivity={activity} />
      </div>
    );
  }
  return <StaffLogin />;
}
