"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { useAuth, type SessionUser } from "../auth";
import { ApiError, call } from "../client-api";
import { applyLocally, evaluateOffline } from "./offline";
import { useBrowserOnline } from "./use-device";
import type { Counters, OfflinePack, QueuedScan, ScanKind, ScanView, TodaySession } from "./types";
import { load, remove, save, update } from "./vault";

type CallOptions = Parameters<typeof call>[1];

const PACK_EVERY_MS = 10 * 60_000;
const SYNC_EVERY_MS = 30_000;

/** Sem resposta da API: rede em baixo ou servidor inacessível (o proxy responde 502/504). */
const isOffline = (e: unknown) => e instanceof ApiError && (e.code === "OFFLINE" || e.status === 502 || e.status === 503 || e.status === 504);

/** O Bar lê sempre snacks e o Porteiro sempre entradas; gestores seguem o nome do posto. */
export const kindOf = (user: SessionUser): ScanKind =>
  user.role === "STAFF_BAR" ? "BAR" : user.role === "STAFF_DOOR" ? "DOOR" : /\bbar\b/i.test(user.post ?? "") ? "BAR" : "DOOR";

export interface AdmitResult {
  admitted: number;
  items?: ScanView["items"];
  snacks?: ScanView["snacks"];
  offline: boolean;
}

/**
 * Estado do posto de trabalho: ligação, pacote do dia, fila de leituras sem rede, sessões do dia
 * com contadores em tempo real (canal staff:{cinemaId}).
 */
export function useDesk(user: SessionUser) {
  const { api, token } = useAuth();
  const browserOnline = useBrowserOnline();
  const [unreachable, setUnreachable] = useState(false);
  const online = browserOnline && !unreachable;
  const [pack, setPack] = useState<OfflinePack | null>(null);
  const [pending, setPending] = useState(0);
  const [sessions, setSessions] = useState<TodaySession[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const syncing = useRef(false);
  const kind = kindOf(user);

  /** Pedido com o token actual; só renova a sessão se a API responder 401 (sem rede nunca termina a sessão). */
  const request = useCallback(
    async <T,>(path: string, options: CallOptions = {}): Promise<T> => {
      const current = token();
      try {
        const result = current ? await call<T>(path, { ...options, token: current }) : await api<T>(path, options);
        setUnreachable(false);
        return result;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401 && current) return api<T>(path, options);
        if (isOffline(error)) setUnreachable(true);
        throw error;
      }
    },
    [api, token],
  );

  const refreshPack = useCallback(async () => {
    try {
      const fresh = await request<OfflinePack>("/staff/offline-pack");
      await save("pack", fresh);
      setPack(fresh);
    } catch {
      // Fica o pacote anterior.
    }
  }, [request]);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await request<TodaySession[]>("/staff/sessions/today?all=true"));
    } catch {
      // Sem rede: os contadores ficam como estavam.
    }
  }, [request]);

  const enqueue = useCallback(async (scan: QueuedScan) => {
    const queue = await update<QueuedScan[]>("queue", (q) => [...(q ?? []), scan]);
    setPending(queue.length);
  }, []);

  const sync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const queue = (await load<QueuedScan[]>("queue")) ?? [];
      if (!queue.length) return;
      const res = await request<{ results: { clientId: string; status: string }[]; conflicts: number }>("/staff/offline-sync", { body: { scans: queue } });
      const done = new Set(res.results.map((r) => r.clientId));
      const left = await update<QueuedScan[]>("queue", (q) => (q ?? []).filter((s) => !done.has(s.clientId)));
      setPending(left.length);
      if (res.conflicts) setNotice(`${res.conflicts} ${res.conflicts === 1 ? "bilhete tinha" : "bilhetes tinham"} entrado noutro posto sem rede. O gestor vê o relatório de conflitos.`);
      await Promise.all([refreshPack(), loadSessions()]);
    } catch {
      // Tenta outra vez mais tarde.
    } finally {
      syncing.current = false;
    }
  }, [loadSessions, refreshPack, request]);

  // Arranque: pacote guardado e fila por sincronizar.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [stored, queue] = await Promise.all([load<OfflinePack>("pack"), load<QueuedScan[]>("queue")]);
      if (!alive) return;
      if (stored && stored.cinema.id === user.cinemaId && new Date(stored.validUntil) > new Date()) setPack(stored);
      setPending(queue?.length ?? 0);
    })();
    return () => {
      alive = false;
    };
  }, [user.cinemaId]);

  // Com rede: pacote do dia actualizado, fila sincronizada.
  useEffect(() => {
    if (!online) return;
    const first = window.setTimeout(() => void Promise.all([sync(), refreshPack()]), 0);
    const packTimer = window.setInterval(() => void refreshPack(), PACK_EVERY_MS);
    const syncTimer = window.setInterval(() => void sync(), SYNC_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(packTimer);
      window.clearInterval(syncTimer);
    };
  }, [online, refreshPack, sync]);

  // Sem resposta da API: verifica a ligação de 10 em 10 segundos.
  useEffect(() => {
    if (!unreachable || !browserOnline) return;
    const timer = window.setInterval(() => {
      call("/health")
        .then(() => setUnreachable(false))
        .catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [unreachable, browserOnline]);

  // Contadores em tempo real (cap. 9.5).
  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    socket.on("connect", async () => {
      await loadSessions(); // também renova o token, se for preciso
      socket.emit("cinema.join", { scope: "staff", token: token() });
    });
    socket.on("admission.recorded", (c: Counters) => {
      setSessions((list) => list.map((s) => (s.id === c.sessionId ? { ...s, sold: c.sold, admitted: c.admitted } : s)));
    });
    return () => {
      socket.close();
    };
  }, [loadSessions, token]);

  const setCounters = useCallback((c: Counters) => {
    setSessions((list) => list.map((s) => (s.id === c.sessionId ? { ...s, sold: c.sold, admitted: c.admitted } : s)));
  }, []);

  /** POST /staff/scan; sem rede, valida com o pacote do dia e guarda a leitura na fila. */
  const scan = useCallback(
    async (input: { token?: string; code?: string }): Promise<ScanView> => {
      if (online) {
        try {
          return await request<ScanView>("/staff/scan", { body: { ...input, kind } });
        } catch (error) {
          if (!isOffline(error)) throw error;
        }
      }
      if (!pack) {
        return { kind, result: "INVALID_SIGNATURE", reason: "NO_PACK", title: "Sem ligação", detail: "Não há lista do dia neste dispositivo. Usa outro posto ou espera pela ligação.", order: null, offline: true };
      }
      const view = await evaluateOffline(pack, input, { kind, roomId: user.roomId ?? null });
      await enqueue({ clientId: crypto.randomUUID(), kind, result: view.result, scannedAt: new Date().toISOString(), orderId: view.order?.id });
      return view;
    },
    [enqueue, kind, online, pack, request, user.roomId],
  );

  const offlineChange = useCallback(
    async (view: ScanView, change: { itemIds?: string[]; snackIds?: string[] }): Promise<AdmitResult> => {
      if (!pack || !view.order) throw new ApiError("OFFLINE", "Sem ligação e sem lista do dia.");
      const at = new Date().toISOString();
      await enqueue({ clientId: crypto.randomUUID(), kind: change.itemIds ? "DOOR" : "BAR", result: "VALID", scannedAt: at, orderId: view.order.id, ...change });
      const next = applyLocally(pack, view.order.id, change, { staff: user.name, post: user.post ?? "" }, at);
      await save("pack", next);
      setPack(next);
      const order = next.orders.find((o) => o.id === view.order!.id)!;
      if (change.itemIds && view.session) {
        const sid = view.session.id;
        setSessions((list) => list.map((s) => (s.id === sid ? { ...s, admitted: s.admitted + change.itemIds!.length } : s)));
      }
      return { admitted: change.itemIds?.length ?? 0, items: order.items.map((i) => ({ ...i, post: i.post ?? null })), snacks: order.snacks, offline: true };
    },
    [enqueue, pack, user.name, user.post],
  );

  /** Entrada total ou parcial (RN-55). */
  const admit = useCallback(
    async (view: ScanView, itemIds: string[]): Promise<AdmitResult> => {
      if (!view.offline) {
        try {
          const r = await request<{ admitted: number; counters: Counters; items: ScanView["items"] }>("/staff/admissions", { body: { orderId: view.order!.id, itemIds } });
          setCounters(r.counters);
          return { admitted: r.admitted, items: r.items, offline: false };
        } catch (error) {
          if (!isOffline(error)) throw error;
        }
      }
      return offlineChange(view, { itemIds });
    },
    [offlineChange, request, setCounters],
  );

  /** Snacks entregues (RN-57). */
  const deliver = useCallback(
    async (view: ScanView, snackIds: string[]): Promise<AdmitResult> => {
      if (!view.offline) {
        try {
          const r = await request<{ delivered: number; snacks: ScanView["snacks"] }>("/staff/snacks/deliver", { body: { orderId: view.order!.id, snackIds } });
          return { admitted: 0, snacks: r.snacks, offline: false };
        } catch (error) {
          if (!isOffline(error)) throw error;
        }
      }
      return offlineChange(view, { snackIds });
    },
    [offlineChange, request],
  );

  return { online, pack, pending, sessions, notice, clearNotice: () => setNotice(null), kind, request, scan, admit, deliver, sync, refreshPack };
}

/** Ao sair: o pacote do dia é apagado; a fila só se já estiver sincronizada. */
export async function forgetDevice() {
  await remove("pack");
  const queue = await load<QueuedScan[]>("queue");
  if (!queue?.length) await remove("queue");
}
