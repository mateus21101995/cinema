"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, call } from "./client-api";
import type { CreatedOrder, Order } from "./types";
import { useRealtime } from "./use-realtime";

/**
 * Acompanha um pedido. Os avisos em tempo real apressam a actualização; a consulta
 * periódica garante que o ecrã avança mesmo que a ligação falhe.
 */
export function useOrder(
  { id, code, accessToken }: Pick<CreatedOrder, "code" | "accessToken"> & { id?: string },
  isFinal: (order: Order) => boolean,
) {
  const [order, setOrder] = useState<Order | null>(null);
  const [missing, setMissing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setOrder(await call<Order>(`/orders/${encodeURIComponent(code)}`, { orderToken: accessToken }));
    } catch (error) {
      if (error instanceof ApiError && error.code === "NOT_FOUND") setMissing(true);
      // Outras falhas são passageiras: a próxima consulta tenta de novo.
    }
  }, [code, accessToken]);

  const done = missing || (order !== null && isFinal(order));
  useEffect(() => {
    if (done) return;
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [done, refresh]);

  useRealtime("order.join", id ?? order?.id ?? "", accessToken, () => void refresh());
  return { order, missing };
}
