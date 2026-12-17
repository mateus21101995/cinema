"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { ApiError, messageOf } from "@/lib/client-api";
import { FORMAT, TICKET, time } from "@/lib/format";
import type { TicketType } from "@/lib/types";
import { useRealtime } from "@/lib/use-realtime";
import { OccupancyBar } from "./charts";
import { CinemaSelect } from "./filters";
import { SeatPicker } from "./seat-picker";
import type { BoxSeat, BoxSeatMap, BoxSession, OrderDetail } from "./types";
import { ErrorNote, isoDay, kz, OkNote, PageTitle, query, StatusBadge, useApiData, useDownload, when } from "./ui";

type Method = "CASH" | "TPA";
interface Quote {
  items: { seatId: string; ticketType: TicketType; price: number }[];
  snacks: { snackId: string; quantity: number; unitPrice: number }[];
  subtotal: number;
  serviceFee: number;
  total: number;
}
interface SaleResult {
  change: number | null;
  order: { id: string; code: string; status: string; total: number; qrSvg: string | null; items: { seat: string; ticketType: TicketType; price: number }[]; movie: { title: string }; session: { startsAt: string; room: string } };
}

const NOTES = [1000, 2000, 5000, 10_000, 20_000, 50_000];

/** Ecrã da bilheteira (cap. 3.5, 10.4, 10.5): vender ao balcão, receber reservas, reimprimir. */
export function BoxOffice() {
  const [cinemaId, setCinemaId] = useState("");
  const [day, setDay] = useState(isoDay(new Date()));
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [tab, setTab] = useState<"sell" | "find">("sell");
  const sessions = useApiData<BoxSession[]>(`/admin/box-office/sessions${query({ date: day, cinemaId })}`);
  const tomorrow = isoDay(new Date(Date.now() + 86_400_000));

  return (
    <div>
      <PageTitle title="Bilheteira" lead="Venda ao balcão sem taxa de serviço. Pagamento em dinheiro ou TPA.">
        <div role="tablist" aria-label="Modo" className="flex gap-1 rounded-xl border border-line p-1">
          {(
            [
              ["sell", "Vender"],
              ["find", "Reservas e reimpressão"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${tab === value ? "bg-zap text-ink" : "text-slate-300 hover:bg-white/5"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </PageTitle>

      {tab === "find" ? (
        <FindOrder />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[17rem_1fr]">
          <aside aria-label="Sessões" className="panel h-fit p-3">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <CinemaSelect value={cinemaId} onChange={setCinemaId} allLabel="Cinema…" />
              {[
                [isoDay(new Date()), "Hoje"],
                [tomorrow, "Amanhã"],
              ].map(([value, label]) => (
                <button key={value} onClick={() => setDay(value)} aria-pressed={day === value} className={`chip ${day === value ? "border-zap text-zap" : ""}`}>
                  {label}
                </button>
              ))}
            </div>
            <ErrorNote>{sessions.error}</ErrorNote>
            {!sessions.data ? (
              <Loading className="h-48" />
            ) : sessions.data.length ? (
              <ul className="grid max-h-[70vh] gap-1.5 overflow-y-auto sm:grid-cols-2 xl:grid-cols-1">
                {sessions.data.map((s) => (
                  <li key={s.id}>
                    <button
                      onClick={() => setSessionId(s.id)}
                      aria-current={sessionId === s.id}
                      disabled={!s.open}
                      className={`w-full rounded-xl border px-3 py-2 text-left transition ${sessionId === s.id ? "border-zap bg-zap/10" : "border-line hover:bg-white/5"} disabled:opacity-40`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <strong className="font-display text-lg tabular-nums">{time(s.startsAt)}</strong>
                        <span className="text-xs text-muted">
                          {s.room} · {FORMAT[s.format]}
                        </span>
                      </span>
                      <span className="block truncate text-sm">{s.movie.title}</span>
                      <span className="mt-1 block">
                        <OccupancyBar sold={s.sold} capacity={s.capacity} />
                      </span>
                      {!s.open && <span className="text-xs text-muted">Venda fechada</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-center text-sm text-muted">Sem sessões à venda neste dia.</p>
            )}
          </aside>
          {sessionId ? (
            <Sale key={sessionId} sessionId={sessionId} onSold={sessions.reload} />
          ) : (
            <div className="panel grid min-h-80 place-items-center p-6 text-center text-muted">Escolhe uma sessão para começar a venda.</div>
          )}
        </div>
      )}
    </div>
  );
}

function Sale({ sessionId, onSold }: { sessionId: string; onSold: () => void }) {
  const { api } = useAuth();
  const map = useApiData<BoxSeatMap>(`/admin/box-office/sessions/${sessionId}/seats`);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [hold, setHold] = useState<{ id: string; expiresAt: string } | null>(null);
  const [types, setTypes] = useState<Record<string, TicketType>>({});
  const [snacks, setSnacks] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [method, setMethod] = useState<Method>("CASH");
  const [cash, setCash] = useState("");
  const [contact, setContact] = useState({ email: "", phone: "", nif: "" });
  const [error, setError] = useState<string | null>(null);
  const [gap, setGap] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saleKey = useRef(crypto.randomUUID());
  const heldId = useRef<string | null>(null);

  useRealtime("session.join", sessionId, undefined, () => map.reload());

  const data = map.data;
  // Ao abrir, retoma a reserva que este funcionário já tinha (ex.: depois de recarregar a página).
  const chosen = useMemo(() => selected ?? new Set(data?.hold?.seatIds ?? []), [selected, data]);
  const holdId = hold?.id ?? (selected === null ? data?.hold?.id : undefined) ?? null;
  const holdUntil = hold?.expiresAt ?? (selected === null ? data?.hold?.expiresAt : undefined);
  const seatById = useMemo(() => new Map((data?.seats ?? []).map((s) => [s.id, s])), [data]);
  const chosenSeats = [...chosen].map((id) => seatById.get(id)).filter((s): s is BoxSeat => Boolean(s)).sort((a, b) => a.y - b.y || a.x - b.x);
  const tableFor = (seat: BoxSeat) => (seat.kind === "VIP" ? data!.prices.vip : data!.prices.standard);
  const typeOf = (seat: BoxSeat): TicketType => {
    const t = types[seat.id];
    return t && tableFor(seat)[t] !== undefined ? t : "NORMAL";
  };
  const ticketsBody = chosenSeats.map((s) => ({ seatId: s.id, type: typeOf(s) }));
  const snackBody = Object.entries(snacks)
    .filter(([, q]) => q > 0)
    .map(([snackId, quantity]) => ({ snackId, quantity }));
  const quoteKey = JSON.stringify([holdId, ticketsBody, snackBody]);

  useEffect(() => {
    if (!holdId || !ticketsBody.length) return;
    let alive = true;
    const t = setTimeout(() => {
      api<Quote>("/admin/box-office/quote", { body: { holdId, tickets: ticketsBody, snacks: snackBody } })
        .then((q) => alive && setQuote(q))
        .catch((e) => alive && setError(messageOf(e)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quoteKey resume os dados do pedido
  }, [api, quoteKey]);

  /** Reserva no servidor exactamente os lugares escolhidos (um pedido de cada vez, pela ordem). */
  function applySelection(next: Set<string>, allowGap = false) {
    const previous = chosen;
    setSelected(next);
    setError(null);
    setGap(null);
    setQuote(null);
    queue.current = queue.current.then(async () => {
      try {
        if (!next.size) {
          const current = heldId.current ?? data?.hold?.id;
          if (current) await api(`/admin/box-office/holds/${current}`, { method: "DELETE" });
          heldId.current = null;
          setHold(null);
          return;
        }
        const h = await api<{ holdId: string; expiresAt: string }>("/admin/box-office/holds", { body: { sessionId, seatIds: [...next], allowGap } });
        heldId.current = h.holdId;
        setHold({ id: h.holdId, expiresAt: h.expiresAt });
      } catch (e) {
        if (e instanceof ApiError && e.code === "SINGLE_SEAT_GAP") setGap(next);
        setError(messageOf(e));
        setSelected(new Set(previous));
        map.reload();
      }
    });
  }

  function toggle(seat: BoxSeat) {
    const next = new Set(chosen);
    if (!next.delete(seat.id)) next.add(seat.id);
    applySelection(next);
  }

  const total = quote?.total ?? 0;
  const received = Number(cash.replace(/\D/g, "")) || 0;
  const change = method === "CASH" && cash ? received - total : null;
  const ready = Boolean(holdId && quote && chosenSeats.length && quote.items.length === chosenSeats.length);

  async function sell() {
    if (!ready || busy) return;
    if (method === "CASH" && cash && received < total) return setError("O valor recebido é inferior ao total.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<SaleResult>("/admin/box-office/orders", {
        body: {
          holdId,
          tickets: ticketsBody,
          snacks: snackBody,
          method,
          cashReceived: method === "CASH" && cash ? received : undefined,
          email: contact.email || undefined,
          phone: contact.phone || undefined,
          nif: contact.nif.trim().toUpperCase() || undefined,
        },
        headers: { "Idempotency-Key": saleKey.current },
      });
      saleKey.current = crypto.randomUUID();
      setResult(res);
      setSelected(new Set());
      heldId.current = null;
      setHold(null);
      setTypes({});
      setSnacks({});
      setQuote(null);
      setCash("");
      setContact({ email: "", phone: "", nif: "" });
      map.reload();
      onSold();
    } catch (e) {
      setError(messageOf(e));
      map.reload();
    } finally {
      setBusy(false);
    }
  }

  if (!data) return map.error ? <ErrorNote>{map.error}</ErrorNote> : <Loading className="h-96" />;
  const { session } = data;
  const typeOptions = (seat: BoxSeat) => Object.entries(tableFor(seat)) as [TicketType, number][];
  const bulkTypes = [...new Set(chosenSeats.flatMap((s) => typeOptions(s).map(([t]) => t)))];

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <section aria-label="Mapa da sala" className="panel min-w-0 p-4">
        <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-lg">{session.movie.title}</h2>
            <p className="text-sm text-muted">
              {time(session.startsAt)} · {session.room} · {FORMAT[session.format]} · M/{session.movie.ageRating}
              {data.session.cinema && ` · ${session.cinema.name}`}
            </p>
          </div>
          <p className="text-xs text-muted">Venda ao balcão até {time(session.closesAt)}</p>
        </header>
        <SeatPicker seats={data.seats} selected={chosen} onToggle={toggle} />
      </section>

      <section aria-label="Venda" className="panel flex h-fit flex-col gap-4 p-4 lg:sticky lg:top-4">
        {result && <SaleDone result={result} onClose={() => setResult(null)} />}
        <ErrorNote>{error}</ErrorNote>
        {gap && (
          <button className="btn w-full border-warn/60" onClick={() => applySelection(gap, true)}>
            Reservar mesmo assim
          </button>
        )}

        <div>
          <h3 className="mb-2 flex items-baseline justify-between text-sm">
            <span>Bilhetes ({chosenSeats.length})</span>
            {holdUntil && chosenSeats.length > 0 && <span className="text-xs font-normal text-warn">Guardados até {time(holdUntil)}</span>}
          </h3>
          {chosenSeats.length ? (
            <>
              {chosenSeats.length > 1 && bulkTypes.length > 1 && (
                <div className="mb-2 flex flex-wrap gap-1" aria-label="Aplicar a todos">
                  {bulkTypes.map((t) => (
                    <button key={t} className="chip min-h-8 px-2 text-xs" onClick={() => setTypes(Object.fromEntries(chosenSeats.map((s) => [s.id, t])))}>
                      Todos {TICKET[t].label}
                    </button>
                  ))}
                </div>
              )}
              <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {chosenSeats.map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <span className={`w-12 shrink-0 rounded-md px-1.5 py-1 text-center text-sm font-bold ${s.kind === "VIP" ? "bg-vip" : "bg-zap text-ink"}`}>
                      {s.row}
                      {s.number}
                    </span>
                    <label className="sr-only" htmlFor={`type-${s.id}`}>
                      Tipo de bilhete do lugar {s.row}
                      {s.number}
                    </label>
                    <select id={`type-${s.id}`} className="field min-h-9 flex-1 py-1 text-sm" value={typeOf(s)} onChange={(e) => setTypes({ ...types, [s.id]: e.target.value as TicketType })}>
                      {typeOptions(s).map(([t, price]) => (
                        <option key={t} value={t}>
                          {TICKET[t].label} · {kz(price)}
                        </option>
                      ))}
                    </select>
                    <button className="btn min-h-9 px-2.5" aria-label={`Retirar ${s.row}${s.number}`} onClick={() => toggle(s)}>
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              {chosenSeats.some((s) => typeOf(s) === "STUDENT") && <p className="mt-2 text-xs text-warn">Estudante: pede o cartão de estudante (RN-21).</p>}
              {chosenSeats.some((s) => typeOf(s) === "CHILD") && <p className="mt-1 text-xs text-warn">Criança: até 12 anos.</p>}
              {chosenSeats.some((s) => typeOf(s) === "SENIOR") && <p className="mt-1 text-xs text-warn">Sénior: a partir de 65 anos.</p>}
            </>
          ) : (
            <p className="text-sm text-muted">Clica nos lugares no mapa, ou usa as setas e a tecla Espaço.</p>
          )}
        </div>

        {data.snacks.length > 0 && (
          <details className="rounded-xl border border-line px-3 py-2">
            <summary className="text-sm font-semibold">Snacks {snackBody.length ? `(${snackBody.reduce((s, x) => s + x.quantity, 0)})` : ""}</summary>
            <ul className="mt-2 space-y-1.5">
              {data.snacks.map((s) => {
                const q = snacks[s.id] ?? 0;
                const max = s.available ?? 99;
                return (
                  <li key={s.id} className="flex items-center gap-2 text-sm">
                    <span aria-hidden>{s.emoji}</span>
                    <span className="flex-1 truncate">
                      {s.name} <span className="text-muted">{kz(s.price)}</span>
                    </span>
                    <button className="btn min-h-8 px-2.5" aria-label={`Menos ${s.name}`} disabled={!q} onClick={() => setSnacks({ ...snacks, [s.id]: q - 1 })}>
                      −
                    </button>
                    <span className="w-5 text-center tabular-nums" aria-label={`${q} ${s.name}`}>
                      {q}
                    </span>
                    <button className="btn min-h-8 px-2.5" aria-label={`Mais ${s.name}`} disabled={q >= Math.min(max, 20)} onClick={() => setSnacks({ ...snacks, [s.id]: q + 1 })}>
                      +
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        <details className="rounded-xl border border-line px-3 py-2">
          <summary className="text-sm font-semibold">Cliente (opcional)</summary>
          <div className="mt-2 grid gap-2">
            <input className="field min-h-10" type="email" placeholder="Email (para enviar o bilhete)" aria-label="Email do cliente" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            <input className="field min-h-10" type="tel" placeholder="Telemóvel 9XX XXX XXX" aria-label="Telemóvel do cliente" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
            <input className="field min-h-10" placeholder="NIF (factura)" aria-label="NIF" value={contact.nif} onChange={(e) => setContact({ ...contact, nif: e.target.value })} />
          </div>
        </details>

        <div className="border-t border-line pt-3">
          <p className="flex items-baseline justify-between">
            <span className="text-sm text-muted">Total (sem taxa de serviço)</span>
            <strong className="font-display text-3xl tabular-nums" aria-live="polite">
              {chosenSeats.length && !quote ? "…" : kz(total)}
            </strong>
          </p>
          <div role="radiogroup" aria-label="Método de pagamento" className="mt-3 grid grid-cols-2 gap-2">
            {(["CASH", "TPA"] as const).map((m) => (
              <button key={m} role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={`btn ${method === m ? "border-zap bg-zap/15 text-zap" : ""}`}>
                {m === "CASH" ? "Dinheiro" : "TPA (cartão)"}
              </button>
            ))}
          </div>
          {method === "CASH" && (
            <div className="mt-3">
              <label className="block text-sm text-muted" htmlFor="cash">
                Valor recebido
              </label>
              <input id="cash" inputMode="numeric" className="field mt-1 text-lg tabular-nums" placeholder="0" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ""))} />
              <div className="mt-2 flex flex-wrap gap-1">
                <button className="chip min-h-8 px-2 text-xs" disabled={!total} onClick={() => setCash(String(total))}>
                  Exacto
                </button>
                {NOTES.filter((n) => n >= total || !total).slice(0, 4).map((n) => (
                  <button key={n} className="chip min-h-8 px-2 text-xs" onClick={() => setCash(String(n))}>
                    {kz(n)}
                  </button>
                ))}
              </div>
              {change !== null && (
                <p className={`mt-2 flex items-baseline justify-between rounded-xl px-3 py-2 ${change < 0 ? "bg-danger/20" : "bg-ok/15"}`} aria-live="polite">
                  <span className="text-sm">{change < 0 ? "Falta" : "Troco"}</span>
                  <strong className="font-display text-2xl tabular-nums">{kz(Math.abs(change))}</strong>
                </p>
              )}
            </div>
          )}
          <button className="btn btn-primary mt-4 w-full text-base" disabled={!ready || busy || (change !== null && change < 0)} onClick={() => void sell()}>
            {busy ? "A registar…" : `Cobrar ${ready ? kz(total) : ""} e emitir`}
          </button>
        </div>
      </section>
    </div>
  );
}

function SaleDone({ result, onClose }: { result: SaleResult; onClose: () => void }) {
  const download = useDownload();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="rounded-xl border border-ok/50 bg-ok/10 p-3" role="status">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm text-ok">Venda registada</p>
          <p className="font-display text-xl font-bold">{result.order.code}</p>
          <p className="text-xs text-muted">
            {result.order.items.map((i) => i.seat).join(", ")} · {kz(result.order.total)}
          </p>
        </div>
        {result.order.qrSvg && <div className="size-20 shrink-0 rounded bg-white p-1" aria-hidden dangerouslySetInnerHTML={{ __html: result.order.qrSvg }} />}
      </div>
      {result.change !== null && (
        <p className="mt-2 text-sm">
          Troco a entregar: <strong className="text-lg">{kz(result.change)}</strong>
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="mt-3 flex gap-2">
        <PrintButton orderId={result.order.id} code={result.order.code} download={download} onError={setError} primary />
        <button className="btn min-h-10" onClick={onClose}>
          Nova venda
        </button>
      </div>
    </div>
  );
}

function PrintButton({ orderId, code, download, onError, primary }: { orderId: string; code: string; download: ReturnType<typeof useDownload>; onError: (m: string | null) => void; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`btn min-h-10 flex-1 ${primary ? "btn-primary" : ""}`}
      disabled={busy}
      onClick={async () => {
        const target = window.open("", "_blank");
        setBusy(true);
        onError(null);
        try {
          await download(`/admin/box-office/orders/${orderId}/ticket.pdf`, `bilhete-${code}.pdf`, target);
        } catch (e) {
          target?.close();
          onError(messageOf(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "A preparar…" : "Imprimir bilhete"}
    </button>
  );
}

/** Procurar pedido por código: receber o pagamento de uma reserva (cap. 10.5) ou reimprimir. */
function FindOrder() {
  const { api } = useAuth();
  const download = useDownload();
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [method, setMethod] = useState<Method>("CASH");
  const [cash, setCash] = useState("");
  const [busy, setBusy] = useState(false);

  async function find(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setOk(null);
    setOrder(null);
    try {
      setOrder(await api<OrderDetail>(`/admin/box-office/orders/by-code/${encodeURIComponent(code.trim())}`));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function pay() {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const received = Number(cash) || undefined;
      const res = await api<SaleResult>(`/admin/box-office/orders/${order.id}/pay`, { body: { method, cashReceived: method === "CASH" ? received : undefined } });
      setOk(`Reserva paga. ${res.change !== null ? `Troco: ${kz(res.change)}.` : ""} Bilhete emitido.`);
      setOrder(await api<OrderDetail>(`/admin/orders/${order.id}`));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const payable = order?.reservation && order.status === "PENDING";
  const change = method === "CASH" && cash && order ? Number(cash) - order.total : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
      <form onSubmit={find} className="panel h-fit p-4">
        <label htmlFor="code" className="text-sm text-muted">
          Código do pedido ou da reserva
        </label>
        <div className="mt-1 flex gap-2">
          <input id="code" className="field font-mono uppercase" placeholder="ZC-XXXXXX" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          <button className="btn btn-primary" disabled={!code.trim()}>
            Procurar
          </button>
        </div>
      </form>
      <div className="space-y-3">
        <ErrorNote>{error}</ErrorNote>
        <OkNote>{ok}</OkNote>
        {order && (
          <section className="panel p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-display text-2xl font-bold">{order.code}</p>
                <p className="text-sm">{order.session.movie}</p>
                <p className="text-sm text-muted">
                  {when(order.session.startsAt)} · {order.session.room} · {order.items.map((i) => i.seat).join(", ")}
                </p>
              </div>
              <div className="text-right">
                <StatusBadge status={order.status} />
                {order.reservation && <p className="mt-1 text-xs text-warn">Reserva (pagar na bilheteira)</p>}
                <p className="mt-1 font-display text-2xl font-bold">{kz(order.total)}</p>
              </div>
            </div>
            {payable && (
              <div className="mt-4 border-t border-line pt-4">
                <p className="text-sm text-muted">Pagar até {when(order.holdExpiresAt)} (30 minutos antes da sessão).</p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-sm">
                  {(["CASH", "TPA"] as const).map((m) => (
                    <button key={m} aria-pressed={method === m} onClick={() => setMethod(m)} className={`btn ${method === m ? "border-zap bg-zap/15 text-zap" : ""}`}>
                      {m === "CASH" ? "Dinheiro" : "TPA"}
                    </button>
                  ))}
                </div>
                {method === "CASH" && (
                  <label className="mt-3 block text-sm text-muted sm:max-w-sm">
                    Valor recebido
                    <input inputMode="numeric" className="field mt-1" value={cash} onChange={(e) => setCash(e.target.value.replace(/\D/g, ""))} />
                  </label>
                )}
                {change !== null && <p className="mt-2 text-sm">{change < 0 ? `Falta ${kz(-change)}` : `Troco: ${kz(change)}`}</p>}
                <button className="btn btn-primary mt-4" disabled={busy || (change !== null && change < 0)} onClick={() => void pay()}>
                  {busy ? "A registar…" : `Receber ${kz(order.total)} e emitir`}
                </button>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {order.status === "ISSUED" && <PrintButton orderId={order.id} code={order.code} download={download} onError={setError} />}
              <Link className="btn" href={`/admin/pedidos?id=${order.id}`}>
                Ver detalhe
              </Link>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
