"use client";

import { useEffect, useEffectEvent } from "react";
import { io } from "socket.io-client";

/**
 * Liga-se a um canal enquanto o componente estiver montado. `onEvent` também é chamado
 * com "reconnected" quando a ligação volta, porque entretanto podem ter-se perdido avisos.
 */
export function useRealtime(
  join: "session.join" | "order.join",
  id: string,
  token: string | undefined,
  onEvent: (event: string, data: { seatIds?: string[] }) => void,
) {
  const handle = useEffectEvent(onEvent);

  useEffect(() => {
    if (!id) return;
    const socket = io({ path: "/socket.io" });
    let connectedBefore = false;
    socket.on("connect", () => {
      socket.emit(join, join === "session.join" ? { sessionId: id } : { orderId: id, token });
      if (connectedBefore) handle("reconnected", {});
      connectedBefore = true;
    });
    socket.onAny((event: string, data) => handle(event, data ?? {}));
    return () => {
      socket.close();
    };
  }, [join, id, token]);
}
