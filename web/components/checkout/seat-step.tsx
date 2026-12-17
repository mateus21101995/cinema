"use client";

import { useState, useTransition } from "react";
import { kz } from "@/lib/format";
import type { Seat, SeatMap } from "@/lib/types";
import { Notice, Summary } from "./summary";

interface Props {
  map: SeatMap;
  selected: ReadonlySet<string>;
  onSelect: (seats: ReadonlySet<string>) => void;
  notice: string | null;
  onContinue: (accessibleNeed: boolean) => Promise<void>;
}

const KIND = { STANDARD: "", VIP: ", VIP", ACCESSIBLE: ", mobilidade reduzida", BLOCKED: "" };

/** Num ecrã estreito, o mapa abre ao centro da sala. */
const centre = (el: HTMLElement | null) => {
  if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
};

function seatStyle(seat: Seat, selected: boolean) {
  if (selected) return "bg-zap text-ink shadow-[0_0_14px] shadow-zap";
  if (seat.taken) return "bg-white/5 text-slate-500";
  if (seat.kind === "VIP") return "bg-vip hover:brightness-150";
  if (seat.kind === "ACCESSIBLE") return "bg-deep hover:brightness-150";
  return "bg-slate-600 hover:bg-slate-400";
}

export function SeatStep({ map, selected, onSelect, notice, onContinue }: Props) {
  const [accessibleNeed, setAccessibleNeed] = useState(false);
  const [pending, startTransition] = useTransition();
  const { seats, maxSeats, accessibleRestricted, prices } = map;

  const chosen = seats.filter((s) => selected.has(s.id));
  const needsDeclaration = accessibleRestricted && chosen.some((s) => s.kind === "ACCESSIBLE");
  const atLimit = selected.size >= maxSeats;
  const total = chosen.reduce((sum, s) => sum + ((s.kind === "VIP" ? prices.vip : prices.standard).NORMAL ?? 0), 0);
  const columns = Math.max(...seats.map((s) => s.x)) + 1;
  const rows = [...new Map(seats.map((s) => [s.y, s.row]))];

  function toggle(seat: Seat) {
    const next = new Set(selected);
    if (!next.delete(seat.id)) next.add(seat.id);
    onSelect(next);
  }

  return (
    <div className="grid animate-rise gap-6 lg:grid-cols-[1fr_20rem]">
      <section aria-label="Mapa da sala" className="panel min-w-0 p-4 sm:p-6">
        <div ref={centre} className="overflow-x-auto pb-2">
          <div className="mx-auto w-fit">
            <div className="mx-auto mb-8 h-10 w-4/5 rounded-t-[50%] border-t-4 border-zap bg-linear-to-b from-zap/25 to-transparent pt-3 text-center text-xs tracking-[0.4em] text-muted">
              ECRÃ
            </div>
            <div
              className="grid gap-1.5"
              style={{ gridTemplateColumns: `1.5rem repeat(${columns}, 1.75rem)` }}
            >
              {rows.map(([y, row]) => (
                <span
                  key={row}
                  aria-hidden
                  className="sticky left-0 z-10 grid place-items-center bg-card text-xs text-muted"
                  style={{ gridRow: y + 1, gridColumn: 1 }}
                >
                  {row}
                </span>
              ))}
              {seats.map((seat) => {
                const isSelected = selected.has(seat.id);
                return (
                  <button
                    key={seat.id}
                    type="button"
                    disabled={!isSelected && (seat.taken || atLimit)}
                    aria-pressed={isSelected}
                    aria-label={`Fila ${seat.row}, lugar ${seat.number}${KIND[seat.kind]}${seat.taken && !isSelected ? ", ocupado" : ""}`}
                    title={`${seat.row}${seat.number}`}
                    onClick={() => toggle(seat)}
                    className={`grid h-7 place-items-center rounded-t-lg rounded-b-sm text-[0.7rem] font-bold transition ${seatStyle(seat, isSelected)}`}
                    style={{ gridRow: seat.y + 1, gridColumn: seat.x + 1 }}
                  >
                    <span aria-hidden>
                      {isSelected ? seat.number : seat.taken ? "×" : seat.kind === "ACCESSIBLE" ? "♿" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-muted">
          <Legend className="bg-slate-600" label="Livre" />
          <Legend className="bg-zap" label="Escolhido" />
          <Legend className="bg-white/5" label="Ocupado" mark="×" />
          {seats.some((s) => s.kind === "VIP") && <Legend className="bg-vip" label="VIP" />}
          {seats.some((s) => s.kind === "ACCESSIBLE") && <Legend className="bg-deep" label="Mobilidade reduzida" mark="♿" />}
        </ul>
      </section>

      <Summary session={map.session}>
        <div className="mt-4 border-t border-line pt-4">
          {notice && <Notice>{notice}</Notice>}
          {chosen.length ? (
            <ul aria-label="Lugares escolhidos" className="flex flex-wrap gap-2">
              {chosen.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => toggle(s)}
                    aria-label={`Retirar ${s.row}${s.number}`}
                    className="rounded-lg bg-zap px-2.5 py-1.5 text-sm font-bold text-ink"
                  >
                    {s.row}
                    {s.number} <span aria-hidden>×</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Toca nos lugares que queres no mapa da sala.</p>
          )}
          {atLimit && <p className="mt-2 text-sm text-muted">Chegaste ao máximo de {maxSeats} lugares por compra.</p>}
          {needsDeclaration && (
            <label className="mt-4 flex gap-3 text-sm">
              <input
                type="checkbox"
                checked={accessibleNeed}
                onChange={(e) => setAccessibleNeed(e.target.checked)}
                className="mt-0.5 size-5 shrink-0 accent-zap"
              />
              O lugar ♿ é para uma pessoa com mobilidade reduzida.
            </label>
          )}
          <p className="mt-5 flex items-baseline justify-between">
            <span className="text-sm text-muted">Preço normal</span>
            <strong className="font-display text-2xl">{kz(total)}</strong>
          </p>
          <button
            disabled={!chosen.length || pending || (needsDeclaration && !accessibleNeed)}
            onClick={() => startTransition(() => onContinue(needsDeclaration && accessibleNeed))}
            className="btn btn-primary mt-3 w-full"
          >
            {pending ? "A reservar…" : "Continuar"}
          </button>
        </div>
      </Summary>
    </div>
  );
}

const Legend = ({ className, label, mark }: { className: string; label: string; mark?: string }) => (
  <li className="flex items-center gap-2">
    <span aria-hidden className={`grid size-5 place-items-center rounded-t-md rounded-b-xs text-[0.65rem] text-white ${className}`}>
      {mark}
    </span>
    {label}
  </li>
);
