"use client";

import { time } from "@/lib/format";
import type { TodaySession } from "@/lib/staff/types";

const MIN = 60_000;

/** Sessões com a entrada aberta agora (RN-53: de 60 min antes a 30 min depois do início). */
const isOpen = (s: TodaySession, now: number) => {
  const start = new Date(s.startsAt).getTime();
  return now >= start - 60 * MIN && now <= start + 30 * MIN;
};

/** Contador de entradas por sessão, actualizado em tempo real (cap. 3.4, 9.5). */
export function SessionsPanel({ sessions, now, roomPost }: { sessions: TodaySession[]; now: number; roomPost: boolean }) {
  const live = sessions.filter((s) => s.status !== "CANCELLED");
  const open = live.filter((s) => isOpen(s, now));
  const next = live.find((s) => new Date(s.startsAt).getTime() > now);
  const featured = open.length ? open : next ? [next] : [];
  const rest = live.filter((s) => !featured.includes(s));

  return (
    <section className="panel p-4" aria-labelledby="sessions">
      <h2 id="sessions" className="text-base">
        {open.length ? "Entrada aberta" : next ? "Próxima sessão" : "Sessões de hoje"}
      </h2>
      {featured.length ? (
        <ul className="mt-2 space-y-3">
          {featured.map((s) => (
            <li key={s.id} className="rounded-xl border border-line p-3">
              <p className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate font-display text-lg font-bold">{s.movie.title}</span>
                <span className="shrink-0 text-lg tabular-nums">{time(s.startsAt)}</span>
              </p>
              <p className="text-sm text-muted">
                {s.room.name} · {s.format === "F3D" ? "3D" : s.format === "VIP" ? "VIP" : "2D"} · M/{s.movie.ageRating}
              </p>
              <Counter admitted={s.admitted} sold={s.sold} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">{roomPost ? "Não há mais sessões nesta sala hoje." : "Não há mais sessões hoje."}</p>
      )}
      {rest.length > 0 && (
        <details className="mt-3">
          <summary className="min-h-11 py-2 text-sm font-semibold text-zap">Todas as sessões de hoje ({live.length})</summary>
          <ul className="mt-1 divide-y divide-line/60 text-sm">
            {rest.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <span className="w-12 tabular-nums">{time(s.startsAt)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {s.movie.title} <span className="text-muted">· {s.room.name}</span>
                </span>
                <span className="tabular-nums text-muted">
                  {s.admitted}/{s.sold}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Counter({ admitted, sold }: { admitted: number; sold: number }) {
  const pct = sold ? Math.round((admitted / sold) * 100) : 0;
  return (
    <div className="mt-2">
      <p className="flex items-baseline gap-2" aria-live="polite">
        <span className="font-display text-4xl font-bold tabular-nums text-ok">{admitted}</span>
        <span className="text-muted">
          de {sold} {sold === 1 ? "bilhete vendido" : "bilhetes vendidos"} já {admitted === 1 ? "entrou" : "entraram"}
        </span>
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full rounded-full bg-ok transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
