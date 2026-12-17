"use client";

import Image from "next/image";
import Link from "next/link";
import { date, FORMAT, kz, TICKET, time } from "@/lib/format";
import type { Order } from "@/lib/types";
import { useOrder } from "@/lib/use-order";
import { Loading } from "./badges";

const inProgress = (o: Order) => o.status === "PAID" || o.status === "AWAITING_PAYMENT" || (o.status === "PENDING" && !o.reservation);

const CLOSED: Partial<Record<Order["status"], [string, string]>> = {
  EXPIRED: ["Este pedido expirou", "O prazo terminou sem pagamento e os lugares ficaram livres."],
  FAILED: ["Pagamento não aprovado", "O pedido foi fechado e os lugares ficaram livres. Não foste cobrado."],
  CANCELLED: ["Pedido cancelado", "Se fizeste algum pagamento, o valor é devolvido pelo mesmo método."],
  REFUNDED: ["Pedido reembolsado", "O valor foi devolvido pelo mesmo método de pagamento."],
};

export function OrderView({ code, accessToken }: { code: string; accessToken: string }) {
  const { order, missing } = useOrder({ code, accessToken }, (o) => !inProgress(o));

  if (missing) return <Heading title="Pedido não encontrado" text="Confirma se abriste o link completo que recebeste." />;
  if (!order) return <Loading />;
  if (inProgress(order)) return <Heading title="A preparar o teu bilhete…" text="Demora só alguns segundos." />;

  const closed = CLOSED[order.status];
  if (closed) {
    return (
      <Heading title={closed[0]} text={closed[1]}>
        <Link href="/filmes" className="btn btn-primary mt-6">
          Ver filmes em exibição
        </Link>
      </Heading>
    );
  }
  return (
    <>
      {order.reservation && order.status === "PENDING" ? (
        <Heading
          title="Lugares reservados"
          text={`Paga ${kz(order.total)} na bilheteira até às ${time(order.holdExpiresAt)} de ${date(order.holdExpiresAt)}. Esta reserva ainda não dá entrada na sala.`}
        />
      ) : (
        <Heading
          ok
          title="Compra confirmada!"
          text={
            order.emailed
              ? `Enviámos o bilhete para ${order.email}.`
              : "Descarrega o PDF ou guarda esta página para mostrares o QR code à entrada."
          }
        />
      )}
      <Ticket order={order} accessToken={accessToken} />
    </>
  );
}

function Heading({ title, text, ok, children }: { title: string; text: string; ok?: boolean; children?: React.ReactNode }) {
  return (
    <div role="status" className="mb-8 animate-rise text-center">
      {ok && (
        <div
          aria-hidden
          className="mx-auto mb-4 grid size-16 place-items-center rounded-full border-2 border-ok bg-ok/15 text-3xl text-ok"
        >
          ✓
        </div>
      )}
      <h1 className="text-3xl">{title}</h1>
      <p className="mx-auto mt-2 max-w-xl text-muted">{text}</p>
      {children}
    </div>
  );
}

function Ticket({ order, accessToken }: { order: Order; accessToken: string }) {
  const { session, movie } = order;
  const students = order.items.some((i) => i.ticketType === "STUDENT");
  return (
    <>
      <article className="grid overflow-hidden rounded-3xl border border-line bg-card md:grid-cols-[1fr_17rem]">
        <div className="flex gap-5 p-6">
          <Image src={movie.posterUrl} alt="" width={128} height={192} unoptimized className="hidden h-48 w-32 rounded-xl object-cover sm:block" />
          <div className="flex-1">
            <h2 className="text-2xl uppercase">{movie.title}</h2>
            <p className="text-sm text-muted">
              M/{movie.ageRating} · {FORMAT[session.format]} · {movie.language}
            </p>
            <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Fact label="Data" value={date(session.startsAt)} />
              <Fact label="Hora" value={time(session.startsAt)} />
              <Fact label="Sala" value={session.room} />
              <Fact label="Lugares" value={order.items.map((i) => i.seat).join(" · ")} />
              <Fact label="Cinema" value={session.cinema} />
              <Fact label="Total" value={kz(order.total)} />
            </dl>
            <ul className="mt-5 space-y-1 border-t border-line pt-4 text-sm text-slate-300">
              {order.items.map((i) => (
                <li key={i.seat}>
                  {i.seat}: {TICKET[i.ticketType].label}
                </li>
              ))}
              {order.snacks.map((s) => (
                <li key={s.name}>
                  {s.quantity} × {s.name}, para levantar no bar
                </li>
              ))}
            </ul>
            {students && <p className="mt-3 text-sm text-warn">Leva o cartão de estudante: é pedido à entrada.</p>}
          </div>
        </div>
        <div className="flex flex-col items-center justify-center border-dashed border-slate-400 bg-white p-6 text-center text-ink max-md:border-t-2 md:border-l-2">
          {order.qrSvg && (
            <Image
              src={`data:image/svg+xml;utf8,${encodeURIComponent(order.qrSvg)}`}
              alt="QR code do bilhete"
              width={208}
              height={208}
              unoptimized
            />
          )}
          <p className="mt-2 font-display text-xl font-bold tracking-wider">{order.code}</p>
          <p className="mt-1 text-xs text-slate-600">
            {order.qrSvg ? "Mostra este código à entrada da sala e no bar" : "Mostra este código na bilheteira"}
          </p>
        </div>
      </article>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {order.qrSvg && (
          <a
            href={`/api/v1/orders/${order.code}/ticket.pdf?t=${encodeURIComponent(accessToken)}`}
            className="btn btn-primary"
            download
          >
            Descarregar PDF
          </a>
        )}
        <a href={calendarFile(order)} download={`cinema-${order.code}.ics`} className="btn">
          Adicionar ao calendário
        </a>
      </div>
    </>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs text-muted uppercase">{label}</dt>
    <dd className="font-semibold">{value}</dd>
  </div>
);

function calendarFile({ code, movie, session, items }: Order) {
  const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const escape = (text: string) => text.replace(/([\;,])/g, "\\$1");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Cinema//PT",
    "BEGIN:VEVENT",
    `UID:${code}@zap-cinemas`,
    `DTSTAMP:${stamp(session.startsAt)}`,
    `DTSTART:${stamp(session.startsAt)}`,
    `DTEND:${stamp(session.endsAt)}`,
    `SUMMARY:${escape(movie.title)}`,
    `LOCATION:${escape(`${session.cinema}, ${session.address}`)}`,
    `DESCRIPTION:${escape(`${session.room}, lugares ${items.map((i) => i.seat).join(", ")}. Pedido ${code}.`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join("\r\n"))}`;
}
