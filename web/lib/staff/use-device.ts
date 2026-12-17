"use client";

import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

/** Ecrã sempre ligado enquanto o painel estiver aberto (cap. 11). */
export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        // Sem suporte ou poupança de bateria: o ecrã pode apagar-se.
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

export const IDLE_MS = 30 * 60_000;
export const MAX_SESSION_MS = 8 * 3_600_000;

/** Saída automática após 30 minutos sem uso ou 8 horas de sessão (cap. 11.2). */
export function useAutoLogout(startedAt: number | null, onExpire: () => void, onActivity?: (at: number) => void) {
  const last = useRef(0);
  const expire = useEffectEvent(onExpire);
  const touch = useEffectEvent((at: number) => onActivity?.(at));

  useEffect(() => {
    last.current = Date.now();
    const activity = () => {
      const now = Date.now();
      if (now - last.current > 60_000) touch(now);
      last.current = now;
    };
    const events = ["pointerdown", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, activity, { passive: true }));
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - last.current > IDLE_MS || (startedAt && now - startedAt > MAX_SESSION_MS)) expire();
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, activity));
      window.clearInterval(timer);
    };
  }, [startedAt]);
}

const subscribeMinute = (notify: () => void) => {
  const timer = setInterval(notify, 15_000);
  return () => clearInterval(timer);
};

/** Hora actual, arredondada ao minuto (para escolher a sessão em curso). */
export const useMinute = () =>
  useSyncExternalStore(
    subscribeMinute,
    () => Math.floor(Date.now() / 60_000) * 60_000,
    () => 0,
  );

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

export const useBrowserOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
