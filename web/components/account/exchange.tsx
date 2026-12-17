"use client";

import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import type { ExchangeQuote, ExchangeResult, MyOrder } from "@/lib/account/types";
import { useAuth } from "@/lib/auth";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { date, FORMAT, kz, TICKET, time } from "@/lib/format";
import type { Format, Hold, Movie, SeatMap, TicketType } from "@/lib/types";
import { Loading } from "../badges";
import { SeatStep } from "../checkout/seat-step";

interface SessionItem {
  id: string;
  startsAt: string;
  format: Format;
  movie: { title: string; slug: string };
  room: string;
  cinema: { id: string; name: string };
  priceFrom: number | null;
  availability: "AVAILABLE" | "ALMOST_FULL" | "SOLD_OUT";
}

type Stage =
  | { name: "session" }
  | { name: "seats"; map: SeatMap }
  | { name: "confirm"; map: SeatMap; hold: Hold }
  | { name: "paying"; result: Extract<ExchangeResult, { status: "PAYMENT_PENDING" }> }
  | { name: "done"; message: string };

const METHOD_LABEL = { MULTICAIXA_EXPRESS: "Multicaixa Express", MULTICAIXA_REFERENCE: "Referência Multicaixa" } as const;

/** Troca de sessão (RN-40, RN-41, RN-43, RN-52): sessão → lugares → confirmação e diferença. */
export function Exchange({ orderId }: { orderId: string }) {
  const { api } = useAuth();
  const [order, setOrder] = useState<MyOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "session" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<MyOrder>(`/me/orders/${orderId}`)
      .then(setOrder)
      .catch((e) => setError(messageOf(e)));
  }, [api, orderId]);

  async function openSession(sessionId: string) {
    setNotice(null);
    try {
      const map = await call<SeatMap>(`/sessions/${sessionId}/seats`);
      // Mantém o número de lugares do pedido.
      setSelected(new Set(map.hold && map.hold.seatIds.length === order?.items.length ? map.hold.seatIds : []));
      setStage({ name: "seats", map: { ...map, maxSeats: order?.items.length ?? map.maxSeats } });
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  async function hold(map: SeatMap, accessibleNeed: boolean) {
    setNotice(null);
    if (selected.size !== order?.items.length) {
      setNotice(`Escolhe ${order?.items.length} ${order?.items.length === 1 ? "lugar" : "lugares"}, tantos como no pedido.`);
      return;
    }
    try {
      const created = await call<{ holdId: string; seatIds: string[]; expiresAt: string }>("/holds", {
        body: { sessionId: map.session.id, seatIds: [...selected], accessibleNeed },
      });
      setStage({ name: "confirm", map, hold: { id: created.holdId, seatIds: created.seatIds, expiresAt: created.expiresAt } });
    } catch (e) {
      setNotice(messageOf(e));
      if (e instanceof ApiError && e.code === "SEAT_TAKEN") await openSession(map.session.id);
    }
  }

  if (error) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-muted">{error}</p>
        <Link href="/conta/bilhetes" className="btn mt-4">
          Voltar aos bilhetes
        </Link>
      </div>
    );
  }
  if (!order) return <Loading />;
  if (!order.canExchange && stage.name !== "done" && stage.name !== "paying") {
    return (
      <div className="panel p-8 text-center">
        <h2 className="text-xl">Este pedido não pode ser trocado</h2>
        <p className="mt-2 text-muted">
          A troca é possível uma vez por pedido, até 2 horas antes da sessão, e só se os bilhetes ainda não tiverem sido usados.
        </p>
        <Link href="/conta/bilhetes" className="btn mt-4">
          Voltar aos bilhetes
        </Link>
      </div>
    );
  }

  return (
    <div>
      <div className="panel mb-6 flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <p>
          <span className="text-muted">A trocar: </span>
          <strong>{order.movie.title}</strong> · {date(order.session.startsAt)}, {time(order.session.startsAt)} · {order.session.cinema} ·{" "}
          {order.items.map((i) => i.seat).join(", ")}
        </p>
        <p className="text-muted">Pedido {order.code}</p>
      </div>
      {notice && (
        <p role="alert" className="mb-4 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
          {notice}
        </p>
      )}
      {stage.name === "session" && <SessionPicker order={order} onPick={(id) => void openSession(id)} />}
      {stage.name === "seats" && (
        <>
          <button type="button" className="btn mb-4" onClick={() => setStage({ name: "session" })}>
            ← Escolher outra sessão
          </button>
          <SeatStep
            map={stage.map}
            selected={selected}
            onSelect={(s) => {
              setNotice(null);
              setSelected(s);
            }}
            notice={null}
            onContinue={(need) => hold(stage.map, need)}
          />
        </>
      )}
      {stage.name === "confirm" && (
        <Confirm
          order={order}
          map={stage.map}
          hold={stage.hold}
          onBack={() => void openSession(stage.map.session.id)}
          onResult={(result) => {
            if (result.status === "DONE") {
              setStage({
                name: "done",
                message:
                  result.creditBack > 0
                    ? `A nova sessão é mais barata: ${kz(result.creditBack)} ficaram em crédito na tua conta.`
                    : result.paid
                      ? `Pagaste a diferença de ${kz(result.paid)} com o crédito da conta.`
                      : "A troca não teve custo.",
              });
            } else setStage({ name: "paying", result });
          }}
        />
      )}
      {stage.name === "paying" && (
        <PaymentWait
          orderId={order.id}
          result={stage.result}
          onDone={(message) => setStage({ name: "done", message })}
          onFailed={(message) => {
            setNotice(message);
            setStage({ name: "session" });
          }}
        />
      )}
      {stage.name === "done" && (
        <div role="status" className="panel mx-auto max-w-lg p-8 text-center">
          <div aria-hidden className="mx-auto mb-4 grid size-16 place-items-center rounded-full border-2 border-ok bg-ok/15 text-3xl text-ok">
            ✓
          </div>
          <h2 className="text-2xl">Sessão trocada</h2>
          <p className="mt-2 text-muted">
            {stage.message} O QR code anterior deixou de valer: usa o novo, que está em &quot;Os meus bilhetes&quot; e foi enviado por email.
          </p>
          <Link href="/conta/bilhetes" className="btn btn-primary mt-6">
            Ver o novo bilhete
          </Link>
        </div>
      )}
    </div>
  );
}

function SessionPicker({ order, onPick }: { order: MyOrder; onPick: (sessionId: string) => void }) {
  const [movies, setMovies] = useState<Movie[] | null>(null);
  const [slug, setSlug] = useState(order.movie.slug);
  const [sessions, setSessions] = useState<SessionItem[] | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    call<Movie[]>("/movies?status=now")
      .then(setMovies)
      .catch(() => setMovies([]));
  }, []);

  useEffect(() => {
    let stale = false;
    call<SessionItem[]>(`/sessions?movie=${encodeURIComponent(slug)}`)
      .then((list) => !stale && setSessions(list))
      .catch(() => !stale && setSessions([]));
    return () => {
      stale = true;
    };
  }, [slug]);

  // Só sessões que ainda não começaram, sem a do pedido. Com snacks, só no mesmo cinema.
  const options = useMemo(
    () =>
      (sessions ?? []).filter(
        (s) =>
          s.id !== order.session.id &&
          new Date(s.startsAt).getTime() > now &&
          s.availability !== "SOLD_OUT" &&
          (!order.snacks.length || s.cinema.id === order.session.cinemaId),
      ),
    [now, order, sessions],
  );
  const days = useMemo(() => {
    const groups = new Map<string, SessionItem[]>();
    for (const s of options) groups.set(date(s.startsAt), [...(groups.get(date(s.startsAt)) ?? []), s]);
    return [...groups];
  }, [options]);

  return (
    <section className="panel p-5">
      <h2 className="text-lg">1. Escolhe a nova sessão</h2>
      <p className="mt-1 text-sm text-muted">
        Podes mudar para outra sessão do mesmo filme ou para outro filme. Se a nova for mais cara pagas a diferença; se for mais
        barata, a diferença fica em crédito na tua conta. A taxa de serviço não é devolvida.
        {order.snacks.length > 0 && " Como o teu pedido tem snacks, só aparecem sessões do mesmo cinema."}
      </p>
      <label className="mt-4 block max-w-sm text-sm text-muted">
        Filme
        <select value={slug} onChange={(e) => setSlug(e.target.value)} className="field mt-1">
          <option value={order.movie.slug}>{order.movie.title} (o mesmo filme)</option>
          {movies
            ?.filter((m) => m.slug !== order.movie.slug)
            .map((m) => (
              <option key={m.slug} value={m.slug}>
                {m.title}
              </option>
            ))}
        </select>
      </label>
      {sessions === null ? (
        <Loading className="mt-4 h-40" />
      ) : days.length === 0 ? (
        <p className="mt-4 text-muted">Não há outras sessões disponíveis para este filme.</p>
      ) : (
        <div className="mt-4 space-y-4">
          {days.map(([day, list]) => (
            <div key={day}>
              <h3 className="text-sm text-muted uppercase">{day}</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {list.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => onPick(s.id)}
                      className="rounded-xl border border-line px-3 py-2 text-left text-sm transition hover:border-zap hover:bg-zap/10"
                    >
                      <strong className="block text-base">{time(s.startsAt)}</strong>
                      <span className="text-xs text-muted">
                        {FORMAT[s.format]} · {s.cinema.name.replace(/^Cinema /, "")} · {s.room}
                        {s.priceFrom !== null && ` · desde ${kz(s.priceFrom)}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Confirm({
  order,
  map,
  hold,
  onBack,
  onResult,
}: {
  order: MyOrder;
  map: SeatMap;
  hold: Hold;
  onBack: () => void;
  onResult: (result: ExchangeResult) => void;
}) {
  const { api } = useAuth();
  const seats = map.seats.filter((s) => hold.seatIds.includes(s.id));
  // Por omissão, os mesmos tipos de bilhete do pedido, pela ordem dos lugares.
  const [types, setTypes] = useState<Record<string, TicketType>>(() =>
    Object.fromEntries(
      seats.map((s, i) => {
        const wanted = order.items[i]?.ticketType ?? "NORMAL";
        const table = s.kind === "VIP" ? map.prices.vip : map.prices.standard;
        return [s.id, table[wanted] !== undefined ? wanted : "NORMAL"];
      }),
    ),
  );
  const [quote, setQuote] = useState<ExchangeQuote | null>(null);
  const [payWith, setPayWith] = useState<"CREDIT" | "MULTICAIXA_EXPRESS" | "MULTICAIXA_REFERENCE" | null>(null);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const tickets = useMemo(() => seats.map((s) => ({ seatId: s.id, type: types[s.id] ?? "NORMAL" })), [seats, types]);
  const key = JSON.stringify(tickets);

  const loadQuote = useCallback(async () => {
    try {
      const q = await api<ExchangeQuote>(`/me/orders/${order.id}/exchange/quote`, { body: { holdId: hold.id, tickets: JSON.parse(key) } });
      setQuote(q);
      setPayWith((current) => current ?? (q.canPayWithCredit ? "CREDIT" : (q.methods[0] ?? null)));
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api, hold.id, key, order.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- só altera estado depois da resposta
    void loadQuote();
  }, [loadQuote]);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const result = await api<ExchangeResult>(`/me/orders/${order.id}/exchange`, {
        body: {
          holdId: hold.id,
          tickets,
          payWith: quote && quote.extra > 0 ? payWith : undefined,
          phone: payWith === "MULTICAIXA_EXPRESS" ? phone : undefined,
        },
      });
      onResult(result);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "VALIDATION_ERROR" ? "Confirma o telemóvel do Multicaixa Express." : messageOf(e));
      setPending(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <section className="panel p-5">
        <h2 className="text-lg">2. Confirma a troca</h2>
        <p className="mt-1 text-sm text-muted">
          {map.session.movie.title} · {date(map.session.startsAt)}, {time(map.session.startsAt)} · {map.session.cinema.name} · {map.session.room}
        </p>
        <ul className="mt-4 divide-y divide-line">
          {seats.map((seat) => {
            const prices = seat.kind === "VIP" ? map.prices.vip : map.prices.standard;
            return (
              <li key={seat.id} className="flex flex-wrap items-center gap-3 py-3">
                <strong className="w-14">
                  {seat.row}
                  {seat.number}
                </strong>
                <select
                  aria-label={`Tipo de bilhete do lugar ${seat.row}${seat.number}`}
                  value={types[seat.id]}
                  onChange={(e) => setTypes((t) => ({ ...t, [seat.id]: e.target.value as TicketType }))}
                  className="field w-auto flex-1"
                >
                  {(Object.keys(prices) as TicketType[]).map((t) => (
                    <option key={t} value={t}>
                      {TICKET[t].label} · {TICKET[t].note}
                    </option>
                  ))}
                </select>
                <span className="w-24 text-right font-semibold">{kz(prices[types[seat.id]] ?? 0)}</span>
              </li>
            );
          })}
        </ul>
        <button type="button" className="btn mt-4" onClick={onBack} disabled={pending}>
          ← Mudar lugares
        </button>
      </section>

      <aside className="panel h-fit p-5">
        <h2 className="text-lg">Valores</h2>
        {!quote ? (
          error ? null : <Loading className="mt-4 h-32" />
        ) : (
          <>
            <dl className="mt-3 space-y-2 text-sm">
              <Row label="Bilhetes actuais" value={kz(quote.oldTickets)} />
              <Row label="Bilhetes novos" value={kz(quote.newTickets)} />
            </dl>
            <p className="mt-4 flex items-baseline justify-between border-t border-line pt-4">
              <span className="text-sm text-muted">{quote.extra > 0 ? "Diferença a pagar" : quote.creditBack > 0 ? "Fica em crédito" : "Diferença"}</span>
              <strong className="font-display text-2xl">{kz(quote.extra || quote.creditBack)}</strong>
            </p>
            <p className="mt-2 text-xs text-muted">
              {quote.extra > 0
                ? "A nova sessão é mais cara: pagas só a diferença."
                : quote.creditBack > 0
                  ? "A nova sessão é mais barata: a diferença fica como crédito na tua conta (não é devolvida em dinheiro)."
                  : "Mesmo preço: a troca não tem custo."}{" "}
              Só podes trocar uma vez; o QR code actual deixa de valer.
            </p>
            {quote.extra > 0 && (
              <fieldset className="mt-4 space-y-2">
                <legend className="mb-1 text-sm text-muted">Pagar a diferença com</legend>
                {quote.canPayWithCredit && (
                  <Choice checked={payWith === "CREDIT"} onChange={() => setPayWith("CREDIT")} label={`Crédito da conta (tens ${kz(quote.credit)})`} />
                )}
                {quote.methods.map((m) => (
                  <Choice key={m} checked={payWith === m} onChange={() => setPayWith(m)} label={METHOD_LABEL[m]} />
                ))}
                {!quote.canPayWithCredit && quote.credit > 0 && (
                  <p className="text-xs text-muted">O teu crédito ({kz(quote.credit)}) não chega para toda a diferença.</p>
                )}
                {payWith === "MULTICAIXA_EXPRESS" && (
                  <label className="block pt-2 text-sm text-muted">
                    Telemóvel do Multicaixa Express
                    <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9XX XXX XXX" className="field mt-1" />
                  </label>
                )}
              </fieldset>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
        <button
          type="button"
          className="btn btn-primary mt-4 w-full"
          disabled={!quote || pending || (quote.extra > 0 && !payWith)}
          onClick={() => void confirm()}
        >
          {pending ? "Um momento…" : quote && quote.extra > 0 && payWith !== "CREDIT" ? `Pagar ${kz(quote.extra)} e trocar` : "Confirmar troca"}
        </button>
      </aside>
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3">
    <dt className="text-muted">{label}</dt>
    <dd className="font-semibold">{value}</dd>
  </div>
);

const Choice = ({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) => (
  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3 text-sm has-checked:border-zap has-checked:bg-zap/10">
    <input type="radio" name="payWith" checked={checked} onChange={onChange} className="size-5 accent-zap" />
    {label}
  </label>
);

function PaymentWait({
  orderId,
  result,
  onDone,
  onFailed,
}: {
  orderId: string;
  result: Extract<ExchangeResult, { status: "PAYMENT_PENDING" }>;
  onDone: (message: string) => void;
  onFailed: (message: string) => void;
}) {
  const { api } = useAuth();
  const finish = useEffectEvent((status: "PENDING" | "DONE" | "FAILED" | "REFUNDED") => {
    if (status === "DONE") onDone(`Pagaste a diferença de ${kz(result.amount)}.`);
    else if (status === "FAILED") onFailed("O pagamento da diferença não foi aprovado. Não foste cobrado e o teu bilhete mantém-se.");
    else if (status === "REFUNDED") onFailed("Os lugares novos deixaram de estar livres. O pagamento vai ser devolvido e o teu bilhete mantém-se.");
  });
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const { status } = await api<{ status: "PENDING" | "DONE" | "FAILED" | "REFUNDED" }>(`/me/orders/${orderId}/exchange/${result.paymentId}`);
        if (status !== "PENDING") clearInterval(timer);
        finish(status);
      } catch {
        // Falha passageira: tenta de novo na próxima volta.
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [api, orderId, result.paymentId]);

  const ins = result.instructions;
  return (
    <section role="status" className="panel mx-auto max-w-lg p-8 text-center">
      <div aria-hidden className="mx-auto size-14 rounded-full border-4 border-line border-t-zap motion-safe:animate-spin" />
      {ins?.reference ? (
        <>
          <h2 className="mt-6 text-2xl">Paga a diferença com esta referência</h2>
          <dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl border border-line bg-ink p-4">
            {[
              ["Entidade", ins.entity],
              ["Referência", ins.reference],
              ["Valor", kz(result.amount)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-bold select-all">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <>
          <h2 className="mt-6 text-2xl">Aprova o pagamento no telemóvel</h2>
          <p className="mt-2 text-muted">Abre a aplicação Multicaixa Express e confirma {kz(result.amount)}.</p>
        </>
      )}
      <p className="mt-4 text-sm text-muted">A troca fica feita assim que recebermos o pagamento. Não feches esta página.</p>
    </section>
  );
}
