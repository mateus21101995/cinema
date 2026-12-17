"use client";

import { useEffect, useEffectEvent } from "react";
import { kz } from "@/lib/format";
import type { CreatedOrder, Order } from "@/lib/types";
import { clock, useSecondsLeft } from "@/lib/use-now";
import { useOrder } from "@/lib/use-order";

interface Props {
  order: CreatedOrder;
  onPaid: () => void;
  onFailed: (order: Order) => void;
  onClosed: () => void;
}

const waiting = (order: Order) => order.status === "AWAITING_PAYMENT";

export function PaymentWait({ order: created, onPaid, onFailed, onClosed }: Props) {
  const { order } = useOrder(created, (o) => !waiting(o));
  const secondsLeft = useSecondsLeft(order?.payment?.expiresAt);

  const finish = useEffectEvent((o: Order) => {
    if (o.status === "PAID" || o.status === "ISSUED") onPaid();
    else if (o.status === "PENDING") onFailed(o);
    else onClosed();
  });
  useEffect(() => {
    if (order && !waiting(order)) finish(order);
  }, [order]);

  const instructions = order?.payment?.instructions;
  return (
    <section role="status" className="panel mx-auto mt-6 max-w-lg animate-rise p-8 text-center">
      <div
        aria-hidden
        className="mx-auto size-14 rounded-full border-4 border-line border-t-zap motion-safe:animate-spin"
      />
      {instructions ? (
        <>
          <h1 className="mt-6 text-2xl">Paga com esta referência</h1>
          <dl className="mt-5 grid grid-cols-3 gap-3 rounded-xl border border-line bg-ink p-4">
            {[
              ["Entidade", instructions.entity],
              ["Referência", instructions.reference],
              ["Valor", order && kz(order.toPay ?? order.total)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-bold select-all">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm text-muted">Esta página avança sozinha quando recebermos o pagamento.</p>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-2xl">Aprova o pagamento no telemóvel</h1>
          <p className="mt-2 text-muted">
            Abre a aplicação Multicaixa Express e confirma{order && ` ${kz(order.toPay ?? order.total)}`}. Não feches esta página.
          </p>
        </>
      )}
      {secondsLeft !== null && (
        <p className="mt-5 font-display text-3xl font-bold text-warn tabular-nums">{clock(secondsLeft)}</p>
      )}
    </section>
  );
}
