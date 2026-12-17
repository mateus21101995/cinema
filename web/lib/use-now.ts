"use client";

import { useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
  const timer = setInterval(notify, 250);
  return () => clearInterval(timer);
};

/** Hora actual em segundos; actualiza o componente uma vez por segundo. */
const useNow = () =>
  useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / 1000),
    () => 0,
  );

/** Segundos que faltam até um instante, nunca negativo. null se não houver instante. */
export function useSecondsLeft(until: string | null | undefined) {
  const now = useNow();
  return until ? Math.max(0, Math.ceil(new Date(until).getTime() / 1000 - now)) : null;
}

export const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
