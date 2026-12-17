"use client";

import { useEffect, useState } from "react";
import { CustomerAuth } from "@/components/account/customer-auth";
import { useAuth } from "@/lib/auth";
import { ApiError, call, messageOf } from "@/lib/client-api";
import { kz, TICKET } from "@/lib/format";
import type { CreatedOrder, Hold, PaymentMethod, Quote, SeatMap, Snack, TicketType } from "@/lib/types";
import { Notice, Row, Summary } from "./summary";

interface Props {
  map: SeatMap;
  hold: Hold;
  notice: string | null;
  onBack: () => void;
  onPaying: (order: CreatedOrder) => void;
  onReserved: (order: CreatedOrder) => void;
  onHoldLost: (message: string) => void;
}

const METHODS: Record<PaymentMethod, { label: string; note: string; tag: string; color: string }> = {
  MULTICAIXA_EXPRESS: { label: "Multicaixa Express", note: "Aprovas no telemóvel", tag: "MCX", color: "bg-danger" },
  MULTICAIXA_REFERENCE: { label: "Referência Multicaixa", note: "Pagas no ATM ou home banking", tag: "REF", color: "bg-deep" },
};

/** Com sessão de cliente iniciada: pontos Cinema Fã, crédito e contactos pré-preenchidos. */
export function OrderForm(props: Props) {
  return (
    <CustomerAuth>
      <OrderFormFields {...props} />
    </CustomerAuth>
  );
}

function OrderFormFields({ map, hold, notice, onBack, onPaying, onReserved, onHoldLost }: Props) {
  const auth = useAuth();
  const signedIn = auth.status === "authenticated";
  const send = signedIn ? auth.api : call;
  const [points, setPoints] = useState(0);
  const [useCredit, setUseCredit] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const seats = map.seats.filter((s) => hold.seatIds.includes(s.id));
  const [types, setTypes] = useState<Record<string, TicketType>>({});
  const [snacks, setSnacks] = useState<Snack[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [payment, setPayment] = useState<{ methods: PaymentMethod[]; simulated: boolean } | null>(null);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [promoCode, setPromoCode] = useState<string>();
  const [promoError, setPromoError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    Promise.all([
      call<Snack[]>(`/sessions/${map.session.id}/snacks`),
      call<{ methods: PaymentMethod[]; simulated: boolean }>("/payments/methods"),
    ])
      .then(([snackList, methods]) => {
        setSnacks(snackList);
        setPayment(methods);
        setMethod(methods.methods[0] ?? null);
      })
      .catch((e) => setError(messageOf(e)));
  }, [map.session.id]);

  const selection = {
    holdId: hold.id,
    tickets: seats.map((s) => ({ seatId: s.id, type: types[s.id] ?? "NORMAL" })),
    snacks: Object.entries(quantities)
      .filter(([, quantity]) => quantity > 0)
      .map(([snackId, quantity]) => ({ snackId, quantity })),
    promoCode,
    // RN-71 e crédito da conta: só com sessão iniciada e com pagamento online.
    points: signedIn && points > 0 ? points : undefined,
    useCredit: signedIn && useCredit ? true : undefined,
  };
  const selectionKey = JSON.stringify(selection);

  // O total vem sempre do servidor (RN-27).
  useEffect(() => {
    if (auth.status === "loading") return;
    let stale = false;
    send<Quote>("/orders/quote", { body: JSON.parse(selectionKey) })
      .then((q) => !stale && setQuote(q))
      .catch((e) => {
        if (stale) return;
        if (e instanceof ApiError && e.code.startsWith("PROMO_")) {
          setPromoError(e.message);
          setPromoCode(undefined);
        } else if (e instanceof ApiError && e.code === "HOLD_EXPIRED") onHoldLost(e.message);
        else if (e instanceof ApiError && (e.code.startsWith("POINTS_") || e.code === "NOT_ENOUGH_POINTS")) {
          setAccountError(e.message);
          setPoints(0);
        } else setError(messageOf(e));
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só recalcular quando a escolha ou a sessão mudam
  }, [selectionKey, auth.status]);

  const reserveMode = payment?.methods.length === 0;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setPending(true);
    try {
      const order = await send<CreatedOrder>("/orders", {
        body: {
          ...selection,
          email: form.get("email"),
          phone: form.get("phone"),
          nif: String(form.get("nif") ?? "").trim() || undefined,
          acceptTerms: form.get("acceptTerms") === "on",
        },
      });
      if (order.status === "PAID") {
        // Pago na totalidade com crédito e/ou pontos: o bilhete é emitido sem pagamento Multicaixa.
        onReserved(order);
        return;
      }
      if (reserveMode) {
        await call(`/orders/${order.id}/reserve`, { method: "POST", orderToken: order.accessToken });
        onReserved(order);
        return;
      }
      await call(`/orders/${order.id}/pay`, {
        orderToken: order.accessToken,
        headers: { "Idempotency-Key": order.id },
        body: { method, phone: method === "MULTICAIXA_EXPRESS" ? form.get("expressPhone") || form.get("phone") : undefined },
      });
      setPending(false);
      onPaying(order);
    } catch (e) {
      if (e instanceof ApiError && e.code === "HOLD_EXPIRED") onHoldLost(e.message);
      else if (e instanceof ApiError && e.code === "VALIDATION_ERROR") {
        setError(validationMessage(e));
      } else setError(messageOf(e));
      setPending(false);
    }
  }

  const setQuantity = (snack: Snack, change: number) =>
    setQuantities((q) => ({ ...q, [snack.id]: Math.min(snack.available, Math.max(0, (q[snack.id] ?? 0) + change)) }));

  return (
    <form onSubmit={submit} className="grid animate-rise gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="min-w-0 space-y-6">
        {notice && <Notice>{notice}</Notice>}

        <section className="panel p-5">
          <h2 className="text-lg">Tipo de bilhete</h2>
          <ul className="mt-2 divide-y divide-line">
            {seats.map((seat) => {
              const prices = seat.kind === "VIP" ? map.prices.vip : map.prices.standard;
              const type = types[seat.id] ?? "NORMAL";
              return (
                <li key={seat.id} className="flex flex-wrap items-center gap-3 py-3">
                  <strong className="w-16">
                    {seat.row}
                    {seat.number}
                    {seat.kind === "VIP" && <span className="ml-1.5 rounded bg-vip px-1 text-xs">VIP</span>}
                  </strong>
                  <select
                    aria-label={`Tipo de bilhete do lugar ${seat.row}${seat.number}`}
                    value={type}
                    onChange={(e) => setTypes((t) => ({ ...t, [seat.id]: e.target.value as TicketType }))}
                    className="field w-auto flex-1"
                  >
                    {(Object.keys(prices) as TicketType[]).map((t) => (
                      <option key={t} value={t}>
                        {TICKET[t].label} · {TICKET[t].note}
                      </option>
                    ))}
                  </select>
                  <span className="w-24 text-right font-semibold">{kz(prices[type] ?? 0)}</span>
                </li>
              );
            })}
          </ul>
        </section>

        {snacks.length > 0 && (
          <section className="panel p-5">
            <h2 className="text-lg">Adiciona snacks</h2>
            <p className="text-sm text-muted">Opcional. Levantas no bar com o mesmo QR code.</p>
            <ul className="mt-4 grid gap-3 sm:grid-cols-3">
              {snacks.map((s) => {
                const quantity = quantities[s.id] ?? 0;
                return (
                  <li key={s.id} className={`rounded-xl border p-4 ${quantity ? "border-zap bg-zap/10" : "border-line"}`}>
                    <div aria-hidden className="text-3xl">
                      {s.emoji}
                    </div>
                    <h3 className="mt-2 text-sm">{s.name}</h3>
                    <p className="text-xs text-muted">{s.description}</p>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-sm font-semibold text-warn">{kz(s.price)}</span>
                      <span className="flex items-center gap-2">
                        {quantity > 0 && (
                          <>
                            <Stepper label={`Retirar ${s.name}`} onClick={() => setQuantity(s, -1)}>
                              −
                            </Stepper>
                            <output aria-label={`Quantidade de ${s.name}`}>{quantity}</output>
                          </>
                        )}
                        <Stepper
                          label={`Adicionar ${s.name}`}
                          disabled={quantity >= s.available}
                          onClick={() => setQuantity(s, 1)}
                        >
                          +
                        </Stepper>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="panel p-5">
          <h2 className="text-lg">Os teus contactos</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm text-muted">
              Email
              <input
                key={auth.user?.id ?? "guest"}
                name="email"
                type="email"
                required
                maxLength={200}
                autoComplete="email"
                defaultValue={auth.user?.email}
                className="field mt-1"
              />
            </label>
            <label className="text-sm text-muted">
              Telemóvel
              <input
                key={auth.user?.id ?? "guest"}
                name="phone"
                type="tel"
                required
                defaultValue={auth.user?.phone?.replace(/^\+244/, "")}
                autoComplete="tel"
                placeholder="9XX XXX XXX"
                className="field mt-1"
              />
            </label>
            <label className="text-sm text-muted sm:col-span-2">
              <span className="block">
                NIF para a factura <span className="text-xs">(opcional)</span>
              </span>
              <input
                name="nif"
                inputMode="text"
                maxLength={20}
                pattern="[0-9A-Za-z ]{9,20}"
                title="O NIF tem entre 9 e 14 letras ou algarismos."
                autoComplete="off"
                className="field mt-1 block sm:max-w-xs"
              />
            </label>
          </div>
        </section>

        {!reserveMode && (
          <AccountFunds
            signedIn={signedIn}
            account={quote?.account ?? null}
            points={points}
            useCredit={useCredit}
            error={accountError}
            onPoints={(value) => {
              setAccountError(null);
              setPoints(value);
            }}
            onCredit={setUseCredit}
            loginHref={`/conta/entrar?next=${encodeURIComponent(`/comprar/${map.session.id}`)}`}
          />
        )}

        <section className="panel p-5">
          <h2 className="text-lg">{reserveMode ? "Pagamento na bilheteira" : "Método de pagamento"}</h2>
          {reserveMode ? (
            <p className="mt-2 text-sm text-slate-300">
              Guardamos os teus lugares até 30 minutos antes da sessão. Paga na bilheteira do cinema com o código da
              reserva. Depois desse prazo, os lugares ficam livres.
            </p>
          ) : (
            <>
              {payment?.simulated && (
                <p className="mt-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
                  Ambiente de teste: o pagamento é simulado e não há cobrança. Um telemóvel terminado em 000 simula uma
                  recusa.
                </p>
              )}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {payment?.methods.map((m) => (
                  <label
                    key={m}
                    className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-4 has-checked:border-zap has-checked:bg-zap/10 has-focus-visible:outline-2 has-focus-visible:outline-zap"
                  >
                    <span aria-hidden className={`rounded-md px-2 py-1.5 text-xs font-bold ${METHODS[m].color}`}>
                      {METHODS[m].tag}
                    </span>
                    <span className="flex-1 text-sm font-semibold">
                      {METHODS[m].label}
                      <span className="block text-xs font-normal text-muted">{METHODS[m].note}</span>
                    </span>
                    <input
                      type="radio"
                      name="method"
                      checked={method === m}
                      onChange={() => setMethod(m)}
                      className="size-5 accent-zap"
                    />
                  </label>
                ))}
              </div>
              {method === "MULTICAIXA_EXPRESS" && (
                <label className="mt-4 block text-sm text-muted">
                  Telemóvel do Multicaixa Express, se for diferente do contacto
                  <input name="expressPhone" type="tel" placeholder="9XX XXX XXX" className="field mt-1" />
                </label>
              )}
            </>
          )}
        </section>
      </div>

      <Summary session={map.session}>
        {quote && (
          <dl className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
            {quote.items.map((i) => {
              const seat = seats.find((s) => s.id === i.seatId);
              return (
                <Row key={i.seatId} label={`${seat?.row}${seat?.number} · ${TICKET[i.ticketType].label}`} value={kz(i.price)} />
              );
            })}
            {quote.snacks.map((s) => (
              <Row
                key={s.snackId}
                label={`${s.quantity} × ${snacks.find((x) => x.id === s.snackId)?.name ?? "Snack"}`}
                value={kz(s.quantity * s.unitPrice)}
              />
            ))}
            {!reserveMode && <Row label="Taxa de serviço" value={kz(quote.serviceFee)} />}
            {quote.discount > 0 && <Row label={`Código ${promoCode ?? ""}`} value={`−${kz(quote.discount)}`} />}
            {quote.pointsDiscount > 0 && <Row label={`${quote.pointsUsed} pontos Cinema Fã`} value={`−${kz(quote.pointsDiscount)}`} />}
            {quote.creditUsed > 0 && <Row label="Crédito da conta" value={`−${kz(quote.creditUsed)}`} />}
          </dl>
        )}

        <div className="mt-4 border-t border-line pt-4">
          <label htmlFor="promo" className="text-sm text-muted">
            Código promocional
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="promo"
              value={promoInput}
              maxLength={40}
              onChange={(e) => setPromoInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              className="field min-w-0 uppercase"
            />
            <button
              type="button"
              className="btn px-4"
              disabled={!promoInput.trim()}
              onClick={() => {
                setPromoError(null);
                setPromoCode(promoInput.trim().toUpperCase());
              }}
            >
              Aplicar
            </button>
          </div>
          {promoError && (
            <p role="alert" className="mt-2 text-sm text-red-300">
              {promoError}
            </p>
          )}
        </div>

        <p className="mt-5 flex items-baseline justify-between">
          <span className="text-sm text-muted">Total a pagar</span>
          <strong className="font-display text-2xl">
            {quote ? kz(reserveMode ? quote.total - quote.serviceFee : quote.toPay) : "…"}
          </strong>
        </p>
        <label className="mt-4 flex items-start gap-2 text-sm text-slate-300">
          <input name="acceptTerms" type="checkbox" required className="mt-0.5 size-5 shrink-0 accent-zap" />
          <span>
            Li e aceito os{" "}
            <a href="/termos" target="_blank" rel="noopener" className="text-zap underline">
              termos e condições
            </a>{" "}
            e a{" "}
            <a href="/privacidade" target="_blank" rel="noopener" className="text-zap underline">
              política de privacidade
            </a>
            .
          </span>
        </label>
        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}
        <button disabled={pending || !quote || !payment} className="btn btn-primary mt-3 w-full">
          {pending ? "Um momento…" : reserveMode ? "Reservar lugares" : quote && quote.toPay === 0 ? "Confirmar compra" : "Pagar"}
        </button>
        <button type="button" onClick={onBack} disabled={pending} className="btn mt-2 w-full">
          Mudar lugares
        </button>
      </Summary>
    </form>
  );
}

interface FundsProps {
  signedIn: boolean;
  account: Quote["account"];
  points: number;
  useCredit: boolean;
  error: string | null;
  onPoints: (points: number) => void;
  onCredit: (use: boolean) => void;
  loginHref: string;
}

/** Pontos Cinema Fã (RN-71) e crédito da conta. Combinam com o código promocional (RN-25). */
function AccountFunds({ signedIn, account, points, useCredit, error, onPoints, onCredit, loginHref }: FundsProps) {
  if (!signedIn) {
    return (
      <p className="rounded-2xl border border-line px-5 py-4 text-sm text-muted">
        Tens conta?{" "}
        <a href={loginHref} className="font-semibold text-zap underline">
          Entra
        </a>{" "}
        para usar os teus pontos Cinema Fã e o crédito, e ganhar pontos com esta compra.
      </p>
    );
  }
  if (!account) return null;
  const options = Array.from({ length: account.maxPoints / account.pointsBlock }, (_, i) => (i + 1) * account.pointsBlock);
  return (
    <section className="panel p-5">
      <h2 className="text-lg">Cinema Fã e crédito</h2>
      <p className="text-sm text-muted">
        Tens {account.points.toLocaleString("pt-PT")} pontos e {kz(account.credit)} de crédito. {account.pointsBlock} pontos ={" "}
        {kz(account.pointsBlockValue)}.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-muted">
          Usar pontos
          <select
            value={points}
            onChange={(e) => onPoints(Number(e.target.value))}
            disabled={!options.length}
            className="field mt-1"
          >
            <option value={0}>{options.length ? "Não usar pontos" : "Ainda não tens pontos suficientes"}</option>
            {options.map((p) => (
              <option key={p} value={p}>
                {p} pontos (−{kz((p / account.pointsBlock) * account.pointsBlockValue)})
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-3 self-end rounded-xl border border-line p-3 text-sm has-checked:border-zap has-checked:bg-zap/10">
          <input
            type="checkbox"
            checked={useCredit}
            disabled={account.credit === 0}
            onChange={(e) => onCredit(e.target.checked)}
            className="size-5 accent-zap"
          />
          Usar o meu crédito ({kz(account.credit)})
        </label>
      </div>
      <p className="mt-3 text-xs text-muted">
        Os descontos nunca deixam o total abaixo da taxa de serviço ({kz(account.serviceFee)}). Se o pedido não for pago, os pontos e o
        crédito voltam para a tua conta.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </section>
  );
}

function validationMessage(e: ApiError) {
  const text = JSON.stringify(e.details ?? "");
  if (text.includes("termos")) return "Tens de aceitar os termos e condições.";
  if (text.includes("NIF")) return "O NIF não parece válido. Confirma ou deixa em branco.";
  return "Confirma o email e o telemóvel. O telemóvel tem de ser angolano (9 dígitos, a começar por 9).";
}

const Stepper = (props: { label: string; disabled?: boolean; onClick: () => void; children: string }) => (
  <button
    type="button"
    aria-label={props.label}
    disabled={props.disabled}
    onClick={props.onClick}
    className="grid size-9 place-items-center rounded-lg bg-zap text-lg font-bold text-ink disabled:opacity-40"
  >
    {props.children}
  </button>
);
