"use client";

import { useSyncExternalStore } from "react";
import type { MyOrder } from "./types";

/**
 * Dados guardados neste dispositivo pela conta de cliente:
 * - uma marca "tem sessão iniciada" (só serve para o cabeçalho mostrar "A minha conta" sem pedir nada à API);
 * - "Os meus bilhetes" (dados e QR), para estarem disponíveis sem internet (cap. 2.6, 3.3).
 * Ao terminar a sessão ou eliminar a conta, tudo é apagado.
 */
const HINT = "zap.customer";
const TICKETS = "zap.tickets.v1";
const EVENT = "zap-account-change";

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Armazenamento cheio ou bloqueado: a conta continua a funcionar online.
  }
  window.dispatchEvent(new Event(EVENT));
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

/** Primeiro nome do cliente com sessão iniciada neste dispositivo, ou null. */
export function useSignedInName() {
  return useSyncExternalStore(subscribe, () => read(HINT), () => null);
}

export const rememberSignedIn = (name: string) => {
  if (read(HINT) !== name) write(HINT, name);
};

export const forgetSignedIn = () => {
  if (read(HINT) !== null) write(HINT, null);
};

export const forgetDevice = () => {
  write(HINT, null);
  write(TICKETS, null);
};

export interface SavedTickets {
  savedAt: string;
  orders: MyOrder[];
}

/** Guarda os próximos bilhetes (só os que dão entrada) para os mostrar sem internet. */
export function saveTickets(orders: MyOrder[]) {
  const usable = orders.filter((o) => o.qrSvg);
  write(TICKETS, JSON.stringify({ savedAt: new Date().toISOString(), orders: usable } satisfies SavedTickets));
}

let cachedRaw: string | null = null;
let cachedValue: SavedTickets | null = null;
const savedSnapshot = () => {
  const raw = read(TICKETS);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedValue = raw ? (JSON.parse(raw) as SavedTickets) : null;
    } catch {
      cachedValue = null;
    }
  }
  return cachedValue;
};

export function useSavedTickets() {
  return useSyncExternalStore(subscribe, savedSnapshot, () => null);
}

const onlineSubscribe = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

export function useOnline() {
  return useSyncExternalStore(onlineSubscribe, () => navigator.onLine, () => true);
}

/** Service worker que guarda "Os meus bilhetes" para abrir sem internet (public/sw.js). */
export function registerTicketsWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then(() => navigator.serviceWorker.ready)
    .then((registration) => {
      // Os ficheiros desta página carregaram antes de o service worker estar activo: pede-lhe que os guarde.
      const urls = performance.getEntriesByType("resource").map((e) => e.name);
      registration.active?.postMessage({ type: "cache-tickets-page", urls });
    })
    .catch(() => undefined);
}
