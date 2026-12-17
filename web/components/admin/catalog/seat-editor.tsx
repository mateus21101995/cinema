"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SeatKind } from "@/lib/types";

/**
 * Editor visual do mapa de lugares (cap. 3.5). A grelha tem colunas (x) e linhas (y);
 * uma coluna vazia entre lugares é um corredor. Funciona com rato (clicar ou arrastar para
 * pintar) e com teclado (setas para mover, Enter/Espaço para aplicar, 1-5 para a ferramenta).
 */

export interface EditorSeat {
  key: string;
  id?: string;
  row: string;
  number: number;
  x: number;
  y: number;
  kind: SeatKind;
  /** Vendido para uma sessão futura: não muda nem sai. */
  locked?: boolean;
  /** Já teve pedidos: pode mudar, mas não ser apagado. */
  hasHistory?: boolean;
}

type Tool = SeatKind | "ERASE";

export const TOOLS: { tool: Tool; label: string; swatch: string }[] = [
  { tool: "STANDARD", label: "Normal", swatch: "bg-slate-500" },
  { tool: "VIP", label: "VIP", swatch: "bg-vip" },
  { tool: "ACCESSIBLE", label: "Mobilidade reduzida", swatch: "bg-zap" },
  { tool: "BLOCKED", label: "Bloqueado", swatch: "bg-danger/70" },
  { tool: "ERASE", label: "Apagar (corredor)", swatch: "border border-dashed border-muted" },
];

const KIND_STYLE: Record<SeatKind, string> = {
  STANDARD: "bg-slate-500/80 text-white",
  VIP: "bg-vip text-white",
  ACCESSIBLE: "bg-zap text-ink",
  BLOCKED: "bg-danger/60 text-white line-through",
};
const KIND_LABEL: Record<SeatKind, string> = { STANDARD: "normal", VIP: "VIP", ACCESSIBLE: "mobilidade reduzida", BLOCKED: "bloqueado" };
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const MAX = { x: 60, y: 40 };

let tmp = 0;
const newKey = () => `novo-${++tmp}`;

/** Letras de fila de cima para baixo; lugares vendidos mantêm a etiqueta e o número. */
export function renumber(seats: EditorSeat[]): EditorSeat[] {
  const lines = [...new Set(seats.map((s) => s.y))].sort((a, b) => a - b);
  const lockedLetters = new Set(seats.filter((s) => s.locked).map((s) => s.row));
  const free = [...LETTERS].filter((l) => !lockedLetters.has(l));
  const out: EditorSeat[] = [];
  for (const y of lines) {
    const line = seats.filter((s) => s.y === y).sort((a, b) => a.x - b.x);
    const locked = line.filter((s) => s.locked);
    const letter = locked[0]?.row ?? free.shift() ?? "Z";
    const taken = new Set(locked.map((s) => s.number));
    let n = 1;
    for (const s of line) {
      if (s.locked) {
        out.push(s);
        continue;
      }
      while (taken.has(n)) n++;
      out.push({ ...s, row: letter, number: n++ });
    }
  }
  return out;
}

export function SeatEditor({
  seats,
  onChange,
  onMessage,
}: {
  seats: EditorSeat[];
  onChange: (seats: EditorSeat[]) => void;
  onMessage: (text: string | null) => void;
}) {
  const [tool, setTool] = useState<Tool>("STANDARD");
  const [extra, setExtra] = useState({ cols: 0, rows: 0 });
  const [focus, setFocus] = useState({ x: 0, y: 0 });
  const painting = useRef(false);
  const cells = useRef(new Map<string, HTMLButtonElement>());

  const cols = Math.min(MAX.x, Math.max(10, ...seats.map((s) => s.x + 2)) + extra.cols);
  const rows = Math.min(MAX.y, Math.max(4, ...seats.map((s) => s.y + 2)) + extra.rows);
  const at = useMemo(() => new Map(seats.map((s) => [`${s.x},${s.y}`, s])), [seats]);
  const rowLabel = (y: number) => seats.find((s) => s.y === y)?.row ?? "";

  useEffect(() => {
    const stop = () => (painting.current = false);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  function apply(x: number, y: number, t: Tool = tool) {
    const seat = at.get(`${x},${y}`);
    if (seat?.locked) {
      onMessage(`O lugar ${seat.row}${seat.number} tem bilhetes vendidos para sessões futuras e não pode ser alterado.`);
      return;
    }
    if (t === "ERASE") {
      if (!seat) return;
      if (seat.hasHistory) {
        onMessage(`O lugar ${seat.row}${seat.number} já foi vendido no passado e não pode ser apagado. Marca-o como bloqueado.`);
        return;
      }
      onMessage(null);
      onChange(seats.filter((s) => s !== seat));
      return;
    }
    onMessage(null);
    if (seat) {
      if (seat.kind !== t) onChange(seats.map((s) => (s === seat ? { ...s, kind: t } : s)));
      return;
    }
    // Lugar novo: fila da linha (ou a letra seguinte) e número a seguir ao maior da fila.
    const line = seats.filter((s) => s.y === y);
    const used = new Set(seats.map((s) => s.row));
    const row = line[0]?.row ?? [...LETTERS].find((l) => !used.has(l)) ?? "Z";
    const number = Math.max(0, ...seats.filter((s) => s.row === row).map((s) => s.number)) + 1;
    onChange([...seats, { key: newKey(), row, number, x, y, kind: t }]);
  }

  function move(e: React.KeyboardEvent) {
    const keys: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const tools: Record<string, Tool> = { "1": "STANDARD", "2": "VIP", "3": "ACCESSIBLE", "4": "BLOCKED", "5": "ERASE", Delete: "ERASE" };
    if (tools[e.key] && e.key !== "Delete") {
      e.preventDefault();
      setTool(tools[e.key]);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      apply(focus.x, focus.y, "ERASE"); // sem mudar a ferramenta escolhida
      return;
    }
    const d = keys[e.key];
    if (!d) return;
    e.preventDefault();
    const next = { x: Math.min(cols - 1, Math.max(0, focus.x + d[0])), y: Math.min(rows - 1, Math.max(0, focus.y + d[1])) };
    setFocus(next);
    cells.current.get(`${next.x},${next.y}`)?.focus();
  }

  const counts = seats.reduce<Record<SeatKind, number>>((acc, s) => ({ ...acc, [s.kind]: acc[s.kind] + 1 }), { STANDARD: 0, VIP: 0, ACCESSIBLE: 0, BLOCKED: 0 });
  const focused = at.get(`${focus.x},${focus.y}`);

  function relabel(patch: Partial<Pick<EditorSeat, "row" | "number">>) {
    if (!focused || focused.locked) return;
    onChange(seats.map((s) => (s === focused ? { ...s, ...patch } : s)));
  }

  return (
    <div>
      <fieldset className="flex flex-wrap gap-1.5">
        <legend className="mb-1 text-sm text-muted">Ferramenta (teclas 1 a 5)</legend>
        {TOOLS.map((t, i) => (
          <label key={t.tool} className="cursor-pointer">
            <input type="radio" name="seat-tool" className="peer sr-only" checked={tool === t.tool} onChange={() => setTool(t.tool)} />
            <span className="chip gap-2 peer-checked:border-zap peer-checked:bg-zap/15 peer-focus-visible:outline-2 peer-focus-visible:outline-zap">
              <span aria-hidden className={`size-3.5 rounded ${t.swatch}`} />
              {t.label}
              <kbd className="text-xs text-muted">{i + 1}</kbd>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className="btn min-h-9 px-3" onClick={() => setExtra((e) => ({ ...e, rows: e.rows + 1 }))} disabled={rows >= MAX.y}>
          + Linha
        </button>
        <button type="button" className="btn min-h-9 px-3" onClick={() => setExtra((e) => ({ ...e, cols: e.cols + 1 }))} disabled={cols >= MAX.x}>
          + Coluna
        </button>
        <button type="button" className="btn min-h-9 px-3" onClick={() => onChange(renumber(seats))} title="Filas A, B, C… de cima para baixo e lugares da esquerda para a direita">
          Renumerar
        </button>
        <span className="text-muted">
          {seats.length} lugares · {counts.VIP} VIP · {counts.ACCESSIBLE} mobilidade reduzida · {counts.BLOCKED} bloqueados
        </span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-ink p-3">
        <div className="mx-auto mb-3 h-1.5 max-w-md rounded-full bg-linear-to-r from-transparent via-zap to-transparent" aria-hidden />
        <p className="mb-3 text-center text-xs tracking-widest text-muted uppercase">Ecrã</p>
        <div
          role="grid"
          aria-label="Mapa de lugares. Setas para mover, Enter para aplicar a ferramenta, Delete para apagar."
          onKeyDown={move}
          className="mx-auto w-max select-none"
        >
          {Array.from({ length: rows }, (_, y) => (
            <div role="row" key={y} className="flex items-center gap-1 py-0.5">
              <span className="w-6 text-right text-xs text-muted" aria-hidden>
                {rowLabel(y)}
              </span>
              {Array.from({ length: cols }, (_, x) => {
                const seat = at.get(`${x},${y}`);
                const isFocus = focus.x === x && focus.y === y;
                const name = seat
                  ? `Lugar ${seat.row}${seat.number}, ${KIND_LABEL[seat.kind]}${seat.locked ? ", vendido (não pode mudar)" : ""}`
                  : `Vazio, linha ${y + 1}, coluna ${x + 1}`;
                return (
                  <button
                    key={x}
                    type="button"
                    role="gridcell"
                    ref={(el) => {
                      if (el) cells.current.set(`${x},${y}`, el);
                      else cells.current.delete(`${x},${y}`);
                    }}
                    tabIndex={isFocus ? 0 : -1}
                    aria-label={name}
                    title={name}
                    onFocus={() => setFocus({ x, y })}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      painting.current = true;
                      setFocus({ x, y });
                      cells.current.get(`${x},${y}`)?.focus();
                      apply(x, y);
                    }}
                    onPointerEnter={() => painting.current && apply(x, y)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        apply(x, y);
                      }
                    }}
                    className={`grid size-7 shrink-0 place-items-center rounded-md text-[10px] font-semibold transition ${
                      seat ? KIND_STYLE[seat.kind] : "border border-dashed border-line/70 hover:border-zap"
                    } ${seat?.locked ? "ring-2 ring-warn" : ""}`}
                  >
                    {seat ? seat.number : ""}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <span className="text-muted">
          Seleccionado:{" "}
          {focused ? (
            <strong className="text-slate-100">
              {focused.row}
              {focused.number} ({KIND_LABEL[focused.kind]}){focused.locked && " · vendido"}
            </strong>
          ) : (
            `vazio (linha ${focus.y + 1}, coluna ${focus.x + 1})`
          )}
        </span>
        {focused && !focused.locked && (
          <>
            <label className="text-xs text-muted">
              Fila
              <input
                value={focused.row}
                maxLength={2}
                onChange={(e) => relabel({ row: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })}
                className="field mt-1 min-h-9 w-16 text-sm"
              />
            </label>
            <label className="text-xs text-muted">
              Número
              <input
                type="number"
                min={1}
                max={99}
                value={focused.number}
                onChange={(e) => relabel({ number: Number(e.target.value) })}
                className="field mt-1 min-h-9 w-20 text-sm"
              />
            </label>
          </>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        Contorno amarelo = lugar com bilhetes vendidos para sessões futuras (não muda). Deixa uma coluna vazia para fazer um corredor.
      </p>
    </div>
  );
}
