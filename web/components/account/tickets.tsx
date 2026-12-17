"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { registerTicketsWorker, saveTickets, useOnline, useSavedTickets } from "@/lib/account/device";
import type { MyOrder } from "@/lib/account/types";
import { useAuth } from "@/lib/auth";
import { ApiError, messageOf } from "@/lib/client-api";
import { date, FORMAT, kz, TICKET, time } from "@/lib/format";
import { Loading } from "../badges";

type Scope = "upcoming" | "past";

/** "Os meus bilhetes" (cap. 3.3): próximos e anteriores, QR também sem internet, troca e cancelamento. */
export function Tickets() {
  const { api, status } = useAuth();
  const online = useOnline();
  const saved = useSavedTickets();
  const [scope, setScope] = useState<Scope>("upcoming");
  const [orders, setOrders] = useState<Record<Scope, MyOrder[] | null>>({ upcoming: null, past: null });
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => registerTicketsWorker(), []);

  const load = useCallback(
    async (which: Scope) => {
      try {
        const list = await api<MyOrder[]>(`/me/orders?scope=${which}`);
        setOrders((o) => ({ ...o, [which]: list }));
        setFailed(false);
        if (which === "upcoming") saveTickets(list);
      } catch (error) {
        setFailed(true);
        if (!(error instanceof ApiError && error.code === "OFFLINE")) setNotice(messageOf(error));
      }
    },
    [api],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- só altera estado depois da resposta
    if (status === "authenticated" && online) void load(scope);
  }, [load, online, scope, status]);

  // Sem ligação (ou se a API falhar), mostra os bilhetes guardados neste dispositivo.
  const offline = !online || (failed && saved !== null);
  const list = offline ? (scope === "upcoming" ? (saved?.orders ?? []) : []) : orders[scope];

  return (
    <div>
      {offline && (
        <p role="status" className="mb-4 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
          Sem ligação à internet. {saved ? `Estes são os bilhetes guardados neste dispositivo (actualizados a ${date(saved.savedAt)}, ${time(saved.savedAt)}).` : "Ainda não há bilhetes guardados neste dispositivo."} O QR code funciona à entrada na mesma.
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 rounded-xl bg-zap/10 px-4 py-3 text-sm text-sky-200">
          {notice}
        </p>
      )}
      <div role="tablist" aria-label="Bilhetes" className="mb-5 inline-grid grid-cols-2 gap-1 rounded-xl border border-line p-1">
        {(
          [
            ["upcoming", "Próximos"],
            ["past", "Anteriores"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={scope === value}
            onClick={() => setScope(value)}
            className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition ${scope === value ? "bg-zap text-ink" : "text-muted hover:text-white"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {list === null ? (
        <Loading className="h-64" />
      ) : list.length === 0 ? (
        <div className="panel p-8 text-center">
          <p className="text-muted">
            {offline && scope === "past"
              ? "Os bilhetes anteriores só aparecem com internet."
              : scope === "upcoming"
                ? "Não tens bilhetes para as próximas sessões."
                : "Ainda não tens bilhetes anteriores."}
          </p>
          {scope === "upcoming" && !offline && (
            <Link href="/filmes" className="btn btn-primary mt-4">
              Ver filmes em exibição
            </Link>
          )}
        </div>
      ) : (
        <ul className="space-y-5">
          {list.map((order) => (
            <li key={order.id}>
              <TicketCard
                order={order}
                offline={offline}
                upcoming={scope === "upcoming"}
                onCancelled={(message) => {
                  setNotice(message);
                  void load("upcoming");
                  setOrders((o) => ({ ...o, past: null }));
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const STATUS: Partial<Record<MyOrder["status"], [string, string]>> = {
  CANCELLED: ["Cancelado", "bg-danger/25 text-red-200"],
  REFUNDED: ["Reembolsado", "bg-danger/25 text-red-200"],
  PARTIALLY_REFUNDED: ["Reembolso parcial", "bg-warn/20 text-warn"],
  PAID: ["A emitir", "bg-zap/20 text-sky-200"],
  PENDING: ["Reserva por pagar", "bg-warn/20 text-warn"],
};

function TicketCard({
  order,
  offline,
  upcoming,
  onCancelled,
}: {
  order: MyOrder;
  offline: boolean;
  upcoming: boolean;
  onCancelled: (message: string) => void;
}) {
  const { session, movie } = order;
  const used = order.items.some((i) => i.admitted);
  const badge = STATUS[order.status];
  return (
    <article className="grid overflow-hidden rounded-2xl border border-line bg-card md:grid-cols-[1fr_15rem]">
      <div className="flex gap-4 p-5">
        <Image
          src={movie.posterUrl}
          alt=""
          width={96}
          height={144}
          unoptimized
          className="hidden h-36 w-24 shrink-0 rounded-xl object-cover sm:block"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl uppercase">{movie.title}</h2>
            {badge && <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${badge[1]}`}>{badge[0]}</span>}
            {used && <span className="rounded-md bg-ok/20 px-2 py-0.5 text-xs font-semibold text-ok">Utilizado</span>}
            {order.exchanged && <span className="rounded-md bg-vip/30 px-2 py-0.5 text-xs font-semibold">Trocado</span>}
          </div>
          <p className="mt-1 text-sm text-muted">
            M/{movie.ageRating} · {FORMAT[session.format]} · Pedido {order.code}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Fact label="Data" value={date(session.startsAt)} />
            <Fact label="Hora" value={time(session.startsAt)} />
            <Fact label="Cinema" value={`${session.cinema} · ${session.room}`} />
            <Fact label="Lugares" value={order.items.map((i) => i.seat).join(" · ")} />
          </dl>
          <p className="mt-3 text-sm text-slate-300">
            {order.items.map((i) => `${i.seat} ${TICKET[i.ticketType].label}`).join(", ")}
            {order.snacks.length > 0 && ` · ${order.snacks.map((s) => `${s.quantity} × ${s.name}`).join(", ")}`}
          </p>
          {!offline && upcoming && (order.status === "ISSUED" || order.status === "PAID") && (
            <Rules order={order} onCancelled={onCancelled} />
          )}
        </div>
      </div>
      <div className="flex flex-col items-center justify-center border-dashed border-slate-400 bg-white p-5 text-center text-ink max-md:border-t-2 md:border-l-2">
        {order.qrSvg ? (
          // eslint-disable-next-line @next/next/no-img-element -- SVG gerado pela API, guardado no dispositivo para funcionar offline
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(order.qrSvg)}`}
            alt={`QR code do pedido ${order.code}`}
            width={176}
            height={176}
          />
        ) : (
          <p className="text-sm text-slate-600">{order.status === "PENDING" ? "Paga na bilheteira com o código" : "Sem QR code"}</p>
        )}
        <p className="mt-2 font-display text-lg font-bold tracking-wider">{order.code}</p>
        {!offline && order.status === "ISSUED" && (
          <a href={`/pedido/${order.code}?t=${encodeURIComponent(order.accessToken)}`} className="mt-1 text-xs font-semibold text-deep underline">
            Abrir bilhete e PDF
          </a>
        )}
      </div>
    </article>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted uppercase">{label}</dt>
    <dd className="font-semibold break-words">{value}</dd>
  </div>
);

const when = (iso: string) => `${date(iso)}, ${time(iso)}`;

/** Regras de troca e cancelamento (RN-40 a RN-44) com os valores deste pedido. */
function Rules({ order, onCancelled }: { order: MyOrder; onCancelled: (message: string) => void }) {
  const used = order.items.some((i) => i.admitted);
  const dialog = useRef<HTMLDialogElement>(null);
  const exchangeNote = used
    ? "Bilhetes já usados à entrada não podem ser trocados nem cancelados."
    : order.exchanged
      ? "Este pedido já foi trocado uma vez."
      : order.canExchange
        ? `Podes trocar de sessão uma vez, sem custo, até ${when(order.exchangeDeadline)}.`
        : "O prazo de troca terminou (até 2 horas antes da sessão).";
  const cancelNote = used
    ? null
    : order.canCancel
      ? `Podes cancelar até ${when(order.cancelDeadline)}.`
      : "Já não é possível cancelar (só até 24 horas antes).";
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="text-xs text-muted">
        {exchangeNote} {cancelNote}
      </p>
      {(order.canExchange || order.canCancel) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {order.canExchange && (
            <Link href={`/conta/bilhetes/${order.id}/trocar`} className="btn min-h-10 px-4">
              Trocar sessão
            </Link>
          )}
          {order.canCancel && (
            <button type="button" className="btn min-h-10 px-4 text-red-200" onClick={() => dialog.current?.showModal()}>
              Cancelar
            </button>
          )}
        </div>
      )}
      {order.canCancel && <CancelDialog ref={dialog} order={order} onCancelled={onCancelled} />}
    </div>
  );
}

function CancelDialog({
  ref,
  order,
  onCancelled,
}: {
  ref: React.RefObject<HTMLDialogElement | null>;
  order: MyOrder;
  onCancelled: (message: string) => void;
}) {
  const { api } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refund = order.cancelRefund;
  const toCredit = refund.destination === "ACCOUNT_CREDIT";

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const result = await api<{ amount: number; destination: string | null; credit: number }>(`/me/orders/${order.id}/cancel`, {
        body: { reason: "Cancelado pelo cliente no site" },
      });
      ref.current?.close();
      onCancelled(
        result.destination === "ACCOUNT_CREDIT"
          ? `Pedido ${order.code} cancelado. ${kz(result.amount)} ficaram em crédito na tua conta (saldo: ${kz(result.credit)}).`
          : `Pedido ${order.code} cancelado. ${kz(result.amount)} vão ser devolvidos pelo mesmo método de pagamento.`,
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={`cancel-${order.id}`}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-line bg-card p-6 text-slate-100 backdrop:bg-black/70"
    >
      <h2 id={`cancel-${order.id}`} className="text-xl">
        Cancelar o pedido {order.code}?
      </h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-300">
        <li>
          {toCredit ? "Recebes" : "Devolvemos"} <strong className="text-white">{kz(refund.amount)}</strong>
          {toCredit ? " em crédito na tua conta, para usares na próxima compra." : " pelo mesmo método de pagamento."}
        </li>
        {order.serviceFee > 0 && <li>A taxa de serviço de {kz(order.serviceFee)} não é devolvida.</li>}
        {order.pointsDiscount > 0 && <li>Os pontos Cinema Fã que usaste voltam para a tua conta.</li>}
        <li>Os lugares ficam livres e o QR code deixa de dar entrada.</li>
        <li>Esta acção não pode ser desfeita.</li>
      </ul>
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={() => ref.current?.close()} disabled={pending}>
          Manter o bilhete
        </button>
        <button type="button" className="btn border-transparent bg-danger text-white hover:brightness-110" onClick={() => void confirm()} disabled={pending}>
          {pending ? "A cancelar…" : "Cancelar pedido"}
        </button>
      </div>
    </dialog>
  );
}
