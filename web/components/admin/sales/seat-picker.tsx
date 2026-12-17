"use client";

import { useRef, useState } from "react";
import type { BoxSeat } from "./types";

const STYLE: Record<BoxSeat["state"], string> = {
  free: "bg-slate-600 hover:bg-slate-400 text-white",
  mine: "bg-zap text-ink shadow-[0_0_10px] shadow-zap",
  held: "bg-warn/30 text-warn",
  sold: "bg-white/5 text-slate-500",
  blocked: "bg-white/5 text-slate-600",
};
const KIND = { STANDARD: "", VIP: ", VIP", ACCESSIBLE: ", mobilidade reduzida", BLOCKED: ", bloqueado" };
const STATE = { free: "livre", mine: "escolhido", held: "reservado por outra pessoa", sold: "vendido", blocked: "indisponível" };

/**
 * Mapa da sala para o balcão: rato ou teclado (setas movem, Espaço/Enter escolhe,
 * como numa grelha). Os lugares escolhidos ficam em `selected`, mesmo antes de a API confirmar.
 */
export function SeatPicker({ seats, selected, onToggle }: { seats: BoxSeat[]; selected: ReadonlySet<string>; onToggle: (seat: BoxSeat) => void }) {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const columns = Math.max(...seats.map((s) => s.x)) + 1;
  const rows = [...new Map(seats.map((s) => [s.y, s.row]))];
  const current = focusId ?? seats.find((s) => s.state === "free")?.id ?? seats[0]?.id;

  function move(from: BoxSeat, dx: number, dy: number) {
    let best: BoxSeat | null = null;
    let bestScore = Infinity;
    for (const s of seats) {
      const ddx = s.x - from.x;
      const ddy = s.y - from.y;
      if (dx && (Math.sign(ddx) !== dx || ddy !== 0)) continue;
      if (dy && Math.sign(ddy) !== dy) continue;
      const score = dx ? Math.abs(ddx) : Math.abs(ddy) * 100 + Math.abs(ddx);
      if (score < bestScore) {
        best = s;
        bestScore = score;
      }
    }
    if (best) {
      setFocusId(best.id);
      refs.current.get(best.id)?.focus();
    }
  }

  function onKey(e: React.KeyboardEvent, seat: BoxSeat) {
    const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = dir[e.key];
    if (d) {
      e.preventDefault();
      move(seat, d[0], d[1]);
    }
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div className="mx-auto w-fit">
        <div className="mx-auto mb-6 h-8 w-4/5 rounded-t-[50%] border-t-4 border-zap bg-linear-to-b from-zap/25 to-transparent pt-2 text-center text-[0.65rem] tracking-[0.4em] text-muted">
          ECRÃ
        </div>
        <div role="group" aria-label="Lugares da sala (setas para mover, Espaço para escolher)" className="grid gap-1" style={{ gridTemplateColumns: `1.25rem repeat(${columns}, 1.6rem)` }}>
          {rows.map(([y, row]) => (
            <span key={row} aria-hidden className="sticky left-0 z-10 grid place-items-center bg-card text-xs text-muted" style={{ gridRow: y + 1, gridColumn: 1 }}>
              {row}
            </span>
          ))}
          {seats.map((seat) => {
            const isSelected = selected.has(seat.id);
            const state = isSelected ? "mine" : seat.state === "mine" ? "free" : seat.state;
            const disabled = !isSelected && (state === "sold" || state === "blocked" || state === "held");
            return (
              <button
                key={seat.id}
                ref={(el) => {
                  if (el) refs.current.set(seat.id, el);
                  else refs.current.delete(seat.id);
                }}
                type="button"
                tabIndex={seat.id === current ? 0 : -1}
                aria-disabled={disabled}
                aria-pressed={isSelected}
                aria-label={`Fila ${seat.row}, lugar ${seat.number}${KIND[seat.kind]}, ${STATE[state]}`}
                title={`${seat.row}${seat.number}${KIND[seat.kind]}`}
                onFocus={() => setFocusId(seat.id)}
                onKeyDown={(e) => onKey(e, seat)}
                onClick={() => !disabled && onToggle(seat)}
                className={`grid h-6 place-items-center rounded-t-md rounded-b-sm text-[0.62rem] font-bold transition ${STYLE[state]} ${
                  seat.kind === "VIP" && state === "free" ? "bg-vip! hover:brightness-150" : ""
                } ${seat.kind === "ACCESSIBLE" && state === "free" ? "bg-deep! hover:brightness-150" : ""} ${disabled ? "cursor-not-allowed" : ""}`}
                style={{ gridRow: seat.y + 1, gridColumn: seat.x + 1 }}
              >
                <span aria-hidden>{isSelected ? seat.number : state === "sold" || state === "blocked" ? "×" : state === "held" ? "•" : seat.kind === "ACCESSIBLE" ? "♿" : ""}</span>
              </button>
            );
          })}
        </div>
      </div>
      <ul className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted">
        <Legend className="bg-slate-600" label="Livre" />
        <Legend className="bg-zap" label="Nesta venda" />
        <Legend className="bg-warn/30 text-warn" label="Reservado (outra venda)" mark="•" />
        <Legend className="bg-white/5 text-slate-500" label="Vendido" mark="×" />
        {seats.some((s) => s.kind === "VIP") && <Legend className="bg-vip" label="VIP" />}
        {seats.some((s) => s.kind === "ACCESSIBLE") && <Legend className="bg-deep" label="Mobilidade reduzida" mark="♿" />}
      </ul>
    </div>
  );
}

const Legend = ({ className, label, mark }: { className: string; label: string; mark?: string }) => (
  <li className="flex items-center gap-1.5">
    <span aria-hidden className={`grid size-4 place-items-center rounded-t-md rounded-b-xs text-[0.6rem] ${className}`}>
      {mark}
    </span>
    {label}
  </li>
);
