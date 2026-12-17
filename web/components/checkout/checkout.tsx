"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, call, messageOf } from "@/lib/client-api";
import type { CreatedOrder, Hold, Order, SeatMap as SeatMapData } from "@/lib/types";
import { clock, useSecondsLeft } from "@/lib/use-now";
import { useRealtime } from "@/lib/use-realtime";
import { Loading } from "../badges";
import { Logo } from "../logo";
import { OrderForm } from "./order-form";
import { PaymentWait } from "./payment-wait";
import { SeatStep } from "./seat-step";

const STEPS = ["Lugares", "Bilhetes e pagamento", "Bilhete"];

type Stage = { name: "seats" } | { name: "form" } | { name: "paying"; order: CreatedOrder };

export const orderUrl = (order: CreatedOrder) => `/pedido/${order.code}?t=${order.accessToken}`;

export function Checkout({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [map, setMap] = useState<SeatMapData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [hold, setHold] = useState<Hold | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "seats" });
  const [notice, setNotice] = useState<string | null>(null);
  const holding = useRef(false);

  const load = useCallback(async () => {
    try {
      const data = await call<SeatMapData>(`/sessions/${sessionId}/seats`);
      setMap(data);
      setHold(data.hold);
      const taken = new Set(data.seats.filter((s) => s.taken).map((s) => s.id));
      setSelected((current) => new Set(data.hold?.seatIds ?? [...current].filter((id) => !taken.has(id))));
      setLoadError(null);
    } catch (error) {
      setLoadError(messageOf(error));
    }
  }, [sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- só altera estado depois da resposta
    void load();
  }, [load]);

  useRealtime("session.join", sessionId, undefined, (event, { seatIds = [] }) => {
    if (event === "reconnected") {
      if (stage.name === "seats" && !holding.current) void load();
      return;
    }
    // Os avisos sobre os meus próprios lugares não os tornam ocupados para mim.
    const others = seatIds.filter((id) => !hold?.seatIds.includes(id) && !(holding.current && selected.has(id)));
    if (!others.length) return;
    const taken = event !== "seats.released";
    setMap((m) => m && { ...m, seats: m.seats.map((s) => (others.includes(s.id) ? { ...s, taken: taken || s.kind === "BLOCKED" } : s)) });
    if (taken && stage.name === "seats" && others.some((id) => selected.has(id))) {
      setSelected(new Set([...selected].filter((id) => !others.includes(id))));
      setNotice("Um dos lugares que escolheste acabou de ser ocupado. Escolhe outro.");
    }
  });

  const secondsLeft = useSecondsLeft(hold?.expiresAt);
  const expired = secondsLeft === 0 && stage.name !== "paying";

  async function reserve(accessibleNeed: boolean) {
    setNotice(null);
    const unchanged = hold && hold.seatIds.length === selected.size && hold.seatIds.every((id) => selected.has(id));
    if (unchanged) return setStage({ name: "form" });
    holding.current = true;
    try {
      const created = await call<{ holdId: string; seatIds: string[]; expiresAt: string }>("/holds", {
        body: { sessionId, seatIds: [...selected], accessibleNeed },
      });
      setHold({ id: created.holdId, seatIds: created.seatIds, expiresAt: created.expiresAt });
      setMap((m) => m && { ...m, seats: m.seats.map((s) => (selected.has(s.id) ? { ...s, taken: false } : s)) });
      setStage({ name: "form" });
    } catch (error) {
      setNotice(messageOf(error));
      if (error instanceof ApiError && error.code !== "SINGLE_SEAT_GAP") await load();
    } finally {
      holding.current = false;
    }
  }

  async function restart(message: string | null = null) {
    setHold(null);
    setSelected(new Set());
    setStage({ name: "seats" });
    setNotice(message);
    await load();
  }

  function paymentFailed(order: Order) {
    setHold((h) => h && { ...h, expiresAt: order.holdExpiresAt });
    setNotice("O pagamento não foi aprovado. Não foste cobrado. Tenta de novo ou escolhe outro método.");
    setStage({ name: "form" });
  }

  return (
    <>
      <header className="border-b border-line/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
          <Logo />
          <ol className="order-last flex w-full gap-2 text-sm sm:order-none sm:w-auto sm:gap-6">
            {STEPS.map((label, i) => {
              const current = stage.name === "seats" ? 0 : 1;
              return (
                <li
                  key={label}
                  aria-current={i === current ? "step" : undefined}
                  className={`flex items-center gap-2 ${i === current ? "font-semibold" : "text-muted"}`}
                >
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                      i < current ? "bg-ok text-ink" : i === current ? "bg-zap text-ink" : "border border-line"
                    }`}
                  >
                    {i < current ? "✓" : i + 1}
                  </span>
                  <span className={i === current ? "" : "max-sm:sr-only"}>{label}</span>
                </li>
              );
            })}
          </ol>
          {secondsLeft !== null && secondsLeft > 0 && stage.name !== "paying" && (
            <p
              role="timer"
              className={`rounded-lg border px-3 py-1.5 text-sm font-semibold tabular-nums ${
                secondsLeft <= 60 ? "animate-pulse border-danger text-red-300" : "border-warn/50 text-warn"
              }`}
            >
              Lugares reservados por {clock(secondsLeft)}
            </p>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {loadError && !map ? (
          <Message title="Não foi possível abrir esta sessão" text={loadError}>
            <button onClick={() => void load()} className="btn btn-primary">
              Tentar de novo
            </button>
            <Link href="/filmes" className="btn">
              Ver filmes
            </Link>
          </Message>
        ) : !map ? (
          <Loading className="h-[36rem]" />
        ) : !map.session.onSale && stage.name === "seats" ? (
          <Message title="A venda online desta sessão já fechou" text="Escolhe outra sessão ou compra na bilheteira.">
            <Link href={`/filmes/${map.session.movie.slug}`} className="btn btn-primary">
              Ver outras sessões
            </Link>
          </Message>
        ) : expired ? (
          <Message title="A reserva expirou" text="Os lugares voltaram a ficar livres. Podes escolher de novo.">
            <button onClick={() => void restart()} className="btn btn-primary">
              Escolher lugares
            </button>
          </Message>
        ) : stage.name === "seats" ? (
          <SeatStep
            map={map}
            selected={selected}
            onSelect={(seats) => {
              setNotice(null);
              setSelected(seats);
            }}
            notice={notice}
            onContinue={reserve}
          />
        ) : (
          <>
            {hold && (
              // Fica montado durante o pagamento: se for recusado, nada do que foi preenchido se perde.
              <div hidden={stage.name === "paying"}>
                <OrderForm
                  map={map}
                  hold={hold}
                  notice={notice}
                  onBack={() => {
                    setNotice(null);
                    setStage({ name: "seats" });
                  }}
                  onPaying={(order) => setStage({ name: "paying", order })}
                  onReserved={(order) => router.push(orderUrl(order))}
                  onHoldLost={(message) => void restart(message)}
                />
              </div>
            )}
            {stage.name === "paying" && (
              <PaymentWait
                order={stage.order}
                onPaid={() => router.push(orderUrl(stage.order))}
                onFailed={paymentFailed}
                onClosed={() => void restart("O pedido foi fechado e os lugares ficaram livres. Se quiseres, começa de novo.")}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}

function Message({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div role="alert" className="panel mx-auto mt-10 max-w-lg p-8 text-center">
      <h1 className="text-xl">{title}</h1>
      <p className="mt-2 text-muted">{text}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
}
