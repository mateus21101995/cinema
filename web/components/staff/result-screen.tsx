"use client";

import { useEffect, useRef, useState } from "react";
import { messageOf } from "@/lib/client-api";
import { time, TICKET } from "@/lib/format";
import { beep, type Tone } from "@/lib/staff/sound";
import type { ScanItem, ScanResult, ScanSnack, ScanView } from "@/lib/staff/types";
import type { AdmitResult } from "@/lib/staff/use-desk";

export const toneOf = (r: ScanResult): Tone =>
  r === "VALID" ? "ok" : r === "WRONG_ROOM" || r === "WRONG_SESSION" || r === "OUT_OF_WINDOW" ? "warn" : "error";

const THEME: Record<Tone, string> = {
  ok: "bg-ok text-ink",
  warn: "bg-warn text-ink",
  error: "bg-danger text-white",
};
const ICON: Record<Tone, string> = { ok: "✓", warn: "!", error: "✕" };

const SEAT_KIND: Record<string, string> = { VIP: "VIP", ACCESSIBLE: "Mobilidade reduzida" };
const AUTO_CLOSE_MS = 2000; // cap. 11.2

interface Props {
  view: ScanView;
  canAdmit: boolean;
  canDeliver: boolean;
  onAdmit: (itemIds: string[]) => Promise<AdmitResult>;
  onDeliver: (snackIds: string[]) => Promise<AdmitResult>;
  onClose: () => void;
}

/**
 * Resultado da leitura em ecrã inteiro, com cor e som (cap. 11.1). Sem nada a confirmar, volta a
 * ler sozinho ao fim de 2 segundos ou ao tocar; um bilhete válido espera pela confirmação.
 */
export function ResultScreen({ view, canAdmit, canDeliver, onAdmit, onDeliver, onClose }: Props) {
  const door = view.kind === "DOOR";
  const pendingItems = (view.items ?? []).filter((i) => !i.admittedAt);
  const pendingSnacks = (view.snacks ?? []).filter((s) => !s.deliveredAt);
  const actionable = view.result === "VALID" && (door ? canAdmit && pendingItems.length > 0 : canDeliver && pendingSnacks.length > 0);

  const [selected, setSelected] = useState<string[]>(() => (door ? pendingItems : pendingSnacks).map((x) => x.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; offline: boolean } | null>(null);
  const [items, setItems] = useState(view.items ?? []);
  const [snacks, setSnacks] = useState(view.snacks ?? []);
  const confirm = useRef<HTMLButtonElement>(null);
  const tone: Tone = done ? "ok" : error ? "error" : toneOf(view.result);

  useEffect(() => {
    beep(toneOf(view.result));
    confirm.current?.focus();
  }, [view]);

  // Volta a ler ao fim de 2 s quando não há nada a confirmar (ou depois de confirmar).
  useEffect(() => {
    if (actionable && !done) return;
    const timer = window.setTimeout(onClose, AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [actionable, done, onClose]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function run() {
    if (!selected.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = door ? await onAdmit(selected) : await onDeliver(selected);
      if (r.items) setItems(r.items);
      if (r.snacks) setSnacks(r.snacks);
      const n = selected.length;
      setDone({
        text: door ? `Entrada registada: ${n} ${n === 1 ? "pessoa" : "pessoas"}` : "Snacks entregues",
        offline: r.offline,
      });
      beep("ok");
    } catch (err) {
      setError(messageOf(err));
      beep("error");
    } finally {
      setBusy(false);
    }
  }

  const allSelected = selected.length === (door ? pendingItems : pendingSnacks).length;
  const label = door
    ? allSelected
      ? `Confirmar entrada${selected.length > 1 ? ` (${selected.length})` : ""}`
      : `Confirmar ${selected.length} de ${pendingItems.length}`
    : `Marcar como entregues${selected.length > 1 ? ` (${selected.length})` : ""}`;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="scan-title"
      aria-describedby="scan-detail"
      className={`fixed inset-0 z-50 flex flex-col overflow-y-auto ${THEME[tone]}`}
      onClick={() => {
        if (!actionable || done) onClose();
      }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col p-4 sm:p-6">
        <header className="flex items-start gap-4">
          <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-black/15 text-4xl font-black sm:size-20 sm:text-5xl">
            {ICON[tone]}
          </span>
          <div className="min-w-0">
            <h2 id="scan-title" className="text-3xl leading-tight sm:text-5xl">
              {done ? done.text : view.title}
            </h2>
            <p id="scan-detail" className="mt-1 text-lg font-semibold sm:text-xl">
              {done ? (done.offline ? "Sem ligação: fica na fila e é enviado quando a ligação voltar." : "A ler o próximo…") : (error ?? view.detail)}
            </p>
            {view.offline && !done && <p className="mt-1 text-sm font-semibold opacity-80">Validado sem internet, com a lista do dia.</p>}
          </div>
        </header>

        {view.movie && view.session && (
          <section className="mt-4 rounded-2xl bg-ink/90 p-4 text-slate-100">
            <p className="font-display text-xl font-bold sm:text-2xl">
              {view.movie.title} <span className="rounded bg-white px-1.5 py-0.5 align-middle text-xs font-bold text-ink">M/{view.movie.ageRating}</span>
            </p>
            <p className="mt-1 text-lg">
              <strong>{view.session.room}</strong> · {time(view.session.startsAt)}
              {view.session.cinema ? ` · ${view.session.cinema}` : ""}
              {view.order?.code ? <span className="text-muted"> · {view.order.code}</span> : null}
            </p>

            {!!view.warnings?.length && (
              <ul className="mt-3 space-y-2" aria-label="Avisos">
                {view.warnings.map((w) => (
                  <li key={w.code} className="rounded-xl border border-warn/60 bg-warn/15 px-3 py-2 font-semibold text-warn">
                    <span aria-hidden>⚠ </span>
                    {w.message}
                  </li>
                ))}
              </ul>
            )}

            {door && !!items.length && (
              <Choices
                legend={`Lugares (${items.length})`}
                rows={items}
                selected={selected}
                onToggle={toggle}
                enabled={actionable && !done}
                render={(i: ScanItem) => (
                  <>
                    <span className="font-display text-2xl font-bold">{i.seat}</span>
                    <span className="text-base">
                      {TICKET[i.ticketType].label}
                      {SEAT_KIND[i.seatKind] ? <span className="ml-2 rounded bg-vip px-1.5 py-0.5 text-xs font-bold text-white">{SEAT_KIND[i.seatKind]}</span> : null}
                    </span>
                  </>
                )}
                status={(i: ScanItem) => (i.admittedAt ? `Entrou às ${time(i.admittedAt)}` : null)}
              />
            )}

            {!!snacks.length && (
              <Choices
                legend="Snacks"
                rows={snacks}
                selected={selected}
                onToggle={toggle}
                enabled={!door && actionable && !done}
                render={(s: ScanSnack) => (
                  <span className="text-lg">
                    <span aria-hidden>{s.emoji} </span>
                    {s.quantity}× {s.name}
                  </span>
                )}
                status={(s: ScanSnack) => (s.deliveredAt ? `Entregue às ${time(s.deliveredAt)}` : door ? "Por levantar no bar" : null)}
              />
            )}
          </section>
        )}

        <div className="mt-auto grid gap-3 pt-4 sm:grid-cols-[1fr_2fr]">
          {actionable && !done ? (
            <>
              <button type="button" onClick={onClose} className="btn min-h-16 border-black/20 bg-black/10 text-lg text-current hover:bg-black/20">
                Cancelar
              </button>
              <button
                ref={confirm}
                type="button"
                disabled={busy || !selected.length}
                onClick={(e) => {
                  e.stopPropagation();
                  void run();
                }}
                className="btn min-h-16 border-transparent bg-ink text-xl text-white hover:bg-ink/85"
              >
                {busy ? "A registar…" : label}
              </button>
            </>
          ) : (
            <button ref={confirm} type="button" onClick={onClose} className="btn min-h-16 border-black/20 bg-black/10 text-lg text-current hover:bg-black/20 sm:col-span-2">
              Ler o próximo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Choices<T extends { id: string }>({
  legend,
  rows,
  selected,
  onToggle,
  enabled,
  render,
  status,
}: {
  legend: string;
  rows: T[];
  selected: string[];
  onToggle: (id: string) => void;
  enabled: boolean;
  render: (row: T) => React.ReactNode;
  status: (row: T) => string | null;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="text-sm text-muted">{legend}</legend>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => {
          const note = status(row);
          const used = note !== null && !enabled;
          const can = enabled && !note;
          return (
            <li key={row.id}>
              <label
                className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2 ${
                  can ? (selected.includes(row.id) ? "border-ok bg-ok/15" : "border-line") : "border-line/60 opacity-80"
                } ${can ? "cursor-pointer" : ""}`}
              >
                {can && (
                  <input
                    type="checkbox"
                    checked={selected.includes(row.id)}
                    onChange={() => onToggle(row.id)}
                    className="size-6 accent-[var(--color-ok)]"
                  />
                )}
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">{render(row)}</span>
                {note && <span className={`text-sm ${used ? "font-semibold text-red-300" : "text-muted"}`}>{note}</span>}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
