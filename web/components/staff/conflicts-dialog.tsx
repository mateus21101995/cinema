"use client";

import { useEffect, useState } from "react";
import { messageOf } from "@/lib/client-api";
import { date, time } from "@/lib/format";
import type { Conflict } from "@/lib/staff/types";
import { Dialog } from "./post-dialog";

type Request = <T>(path: string, options?: { method?: "GET" | "POST"; body?: unknown }) => Promise<T>;

/** RN-58: bilhetes que entraram em dois postos sem internet (últimos 7 dias). Só gestores. */
export function ConflictsDialog({ request, onClose }: { request: Request; onClose: () => void }) {
  const [list, setList] = useState<Conflict[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    request<Conflict[]>("/staff/conflicts?days=7")
      .then(setList)
      .catch((e: unknown) => setError(messageOf(e)));
  }, [request]);

  return (
    <Dialog title="Conflitos sem internet" onClose={onClose}>
      <p className="text-sm text-muted">Leituras sincronizadas depois de o mesmo bilhete já ter entrado noutro posto (últimos 7 dias).</p>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-danger/20 px-3 py-2 text-red-200">
          {error}
        </p>
      )}
      {list && !list.length && <p className="mt-4 font-semibold text-ok">Sem conflitos.</p>}
      {list && list.length > 0 && (
        <ul className="mt-4 space-y-3">
          {list.map((c) => (
            <li key={c.id} className="rounded-xl border border-warn/50 p-3">
              <p className="font-semibold">
                {c.order ? `${c.order.code} · ${c.order.movie} · ${c.order.room} ${time(c.order.startsAt)}` : "Pedido desconhecido"}
              </p>
              {c.order && <p className="text-sm text-muted">Lugares {c.order.seats.join(", ")}</p>}
              <p className="mt-2 text-sm">
                <span className="text-warn">Segunda leitura:</span> {date(c.scannedAt)} {time(c.scannedAt)} · {c.post} · {c.staff}
              </p>
              {c.admissions.map((a) => (
                <p key={a.at + a.post} className="text-sm">
                  <span className="text-ok">Entrada registada:</span> {time(a.at)} · {a.post} · {a.staff}
                  {a.offline ? " (sem internet)" : ""}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
