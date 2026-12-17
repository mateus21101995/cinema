"use client";

import { useEffect, useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { FORMAT, TICKET } from "@/lib/format";
import type { OrderStatus } from "@/lib/types";
import { CinemaSelect } from "./filters";
import type { OrderDetail, OrderRow, Page } from "./types";
import { ACTION, CHANNEL, Empty, ErrorNote, Field, kz, METHOD, Modal, OkNote, PageTitle, Pager, query, STATUS, StatusBadge, Table, Td, Th, Tag, useApiData, useDownload, when } from "./ui";

/** Vendas e bilhetes: pesquisa por código, email, telemóvel, data, estado e canal. */
export function OrdersPage() {
  const [filters, setFilters] = useState({ q: "", status: "", channel: "", from: "", to: "", cinemaId: "" });
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useApiData<Page<OrderRow>>(`/admin/orders${query({ ...filters, page })}`);

  // Ligações de outros ecrãs: /admin/pedidos?id=...
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lido uma vez do endereço
    if (id) setOpenId(id);
  }, []);

  const set = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };

  return (
    <div>
      <PageTitle title="Vendas e bilhetes" lead="Pesquisa pedidos, reenvia bilhetes, cancela e reembolsa." />
      <form
        className="panel mb-4 flex flex-wrap items-end gap-3 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q: text.trim() });
        }}
      >
        <Field label="Código, email ou telemóvel" className="min-w-56 flex-1">
          <input className="field min-h-10" value={text} onChange={(e) => setText(e.target.value)} placeholder="ZC-… ou nome@exemplo.ao" />
        </Field>
        <Field label="Estado">
          <select className="field min-h-10 w-auto" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Todos</option>
            {(Object.keys(STATUS) as OrderStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Canal">
          <select className="field min-h-10 w-auto" value={filters.channel} onChange={(e) => set({ channel: e.target.value })}>
            <option value="">Todos</option>
            <option value="ONLINE">Online</option>
            <option value="BOX_OFFICE">Bilheteira</option>
          </select>
        </Field>
        <Field label="De">
          <input type="date" className="field min-h-10 w-auto" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        </Field>
        <Field label="Até">
          <input type="date" className="field min-h-10 w-auto" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        </Field>
        <CinemaSelect value={filters.cinemaId} onChange={(cinemaId) => set({ cinemaId })} />
        <button className="btn btn-primary min-h-10">Pesquisar</button>
      </form>

      <ErrorNote>{list.error}</ErrorNote>
      <section className="panel p-2">
        {!list.data ? (
          <Loading className="h-64" />
        ) : list.data.items.length ? (
          <>
            <Table
              caption="Pedidos"
              head={
                <>
                  <Th>Pedido</Th>
                  <Th>Sessão</Th>
                  <Th>Cliente</Th>
                  <Th>Estado</Th>
                  <Th right>Total</Th>
                </>
              }
            >
              {list.data.items.map((o) => (
                <tr key={o.id} className="hover:bg-white/5">
                  <Td>
                    <button className="font-mono font-semibold text-zap underline-offset-2 hover:underline" onClick={() => setOpenId(o.id)}>
                      {o.code}
                    </button>
                    <span className="block text-xs text-muted">{when(o.createdAt)}</span>
                  </Td>
                  <Td>
                    {o.movie}
                    <span className="block text-xs text-muted">
                      {when(o.startsAt)} · {o.room} · {o.cinema}
                    </span>
                  </Td>
                  <Td>
                    <span className="block max-w-56 truncate">{o.email || "—"}</span>
                    <span className="block text-xs text-muted">{o.phone}</span>
                  </Td>
                  <Td>
                    <StatusBadge status={o.status} />
                    <span className="mt-1 block text-xs text-muted">
                      {o.reservation ? "Reserva · " : ""}
                      {CHANNEL[o.channel]}
                      {o.method ? ` · ${METHOD[o.method]}` : ""}
                    </span>
                  </Td>
                  <Td right>
                    <strong>{kz(o.total)}</strong>
                    <span className="block text-xs text-muted">{o.tickets} bilh.</span>
                  </Td>
                </tr>
              ))}
            </Table>
            <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        ) : (
          <Empty>Nenhum pedido encontrado.</Empty>
        )}
      </section>

      <Modal open={openId !== null} title="Pedido" onClose={() => setOpenId(null)} wide>
        {openId && <OrderDetailView id={openId} onChanged={list.reload} />}
      </Modal>
    </div>
  );
}

/** Detalhe do pedido com as acções da equipa (reenviar, reimprimir, cancelar/reembolsar). */
export function OrderDetailView({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { api } = useAuth();
  const download = useDownload();
  const { data: o, error, reload } = useApiData<OrderDetail>(`/admin/orders/${id}`);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [refunding, setRefunding] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!o) return error ? <ErrorNote>{error}</ErrorNote> : <Loading className="h-64" />;

  const paidStatus = o.status === "ISSUED" || o.status === "PAID";
  const admitted = o.items.some((i) => i.admittedAt);

  async function resend() {
    setBusy(true);
    setMsg({});
    try {
      await api(`/admin/orders/${id}/resend`, { method: "POST" });
      setMsg({ ok: `Bilhete reenviado${o!.email ? ` para ${o!.email}` : ""}.` });
      reload();
    } catch (e) {
      setMsg({ error: messageOf(e) });
    } finally {
      setBusy(false);
    }
  }

  async function print() {
    const target = window.open("", "_blank");
    setMsg({});
    try {
      await download(`/admin/box-office/orders/${id}/ticket.pdf`, `bilhete-${o!.code}.pdf`, target);
    } catch (e) {
      target?.close();
      setMsg({ error: messageOf(e) });
    }
  }

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-2xl font-bold">{o.code}</p>
          <p className="text-muted">
            Criado {when(o.createdAt, true)} · {CHANNEL[o.channel]}
            {o.seller ? ` · vendido por ${o.seller.name}` : ""}
          </p>
        </div>
        <div className="text-right">
          <StatusBadge status={o.status} />
          {o.reservation && <span className="ml-2 text-xs text-warn">Reserva</span>}
          <p className="mt-1 font-display text-2xl font-bold">{kz(o.total)}</p>
        </div>
      </div>

      <OkNote>{msg.ok}</OkNote>
      <ErrorNote>{msg.error}</ErrorNote>

      <div className="flex flex-wrap gap-2">
        {o.status === "ISSUED" && (
          <>
            <button className="btn min-h-10" onClick={() => void print()}>
              Imprimir bilhete
            </button>
            <button className="btn min-h-10" disabled={busy || (!o.email && !o.phone)} onClick={() => void resend()}>
              Reenviar bilhete
            </button>
          </>
        )}
        {paidStatus && !admitted && (
          <button className="btn min-h-10 border-danger/60 text-red-200" onClick={() => setRefunding(true)}>
            Cancelar e reembolsar
          </button>
        )}
      </div>
      {paidStatus && admitted && <p className="text-xs text-muted">Já houve entrada na sala: não pode ser cancelado (RN-44).</p>}

      {refunding && (
        <RefundForm
          order={o}
          onDone={(text) => {
            setRefunding(false);
            setMsg({ ok: text });
            reload();
            onChanged?.();
          }}
          onCancel={() => setRefunding(false)}
        />
      )}

      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Info label="Sessão">
          {o.session.movie} · {FORMAT[o.session.format]} · M/{o.session.ageRating}
          <br />
          <span className="text-muted">
            {when(o.session.startsAt, true)} · {o.session.room} · {o.session.cinema.name}
          </span>
        </Info>
        <Info label="Cliente">
          {o.customer ? `${o.customer.name} (conta Cinema Fã)` : "Sem conta"}
          <br />
          <span className="text-muted">
            {o.email || "sem email"} · {o.phone || "sem telemóvel"}
            {o.nif ? ` · NIF ${o.nif}` : ""}
          </span>
        </Info>
        <Info label="Valores">
          Subtotal {kz(o.subtotal)}
          {o.discount > 0 && ` · desconto ${kz(o.discount)}${o.promoCode ? ` (${o.promoCode})` : ""}`}
          {o.pointsDiscount > 0 && ` · pontos ${kz(o.pointsDiscount)}`}
          {o.creditUsed > 0 && ` · crédito ${kz(o.creditUsed)}`} · taxa {kz(o.serviceFee)}
        </Info>
        <Info label="Bilhete">
          {o.ticketEmailedAt ? `Enviado por email ${when(o.ticketEmailedAt)}` : "Ainda não enviado por email"}
          {o.cancelReason && (
            <>
              <br />
              <span className="text-red-200">Motivo do cancelamento: {o.cancelReason}</span>
            </>
          )}
        </Info>
      </dl>

      <Section title={`Lugares (${o.items.length})`}>
        <ul className="grid gap-1 sm:grid-cols-2">
          {o.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-2 rounded-lg bg-white/5 px-3 py-1.5">
              <span>
                <strong>{i.seat}</strong> {TICKET[i.ticketType].label}
                {i.kind === "VIP" && <Tag tone="ml-1 bg-vip/40 text-purple-100">VIP</Tag>}
              </span>
              <span className="text-muted">
                {kz(i.price)} · {i.admittedAt ? `entrou ${when(i.admittedAt)}` : "por entrar"}
              </span>
            </li>
          ))}
        </ul>
        {o.snacks.length > 0 && (
          <ul className="mt-2 space-y-1">
            {o.snacks.map((s) => (
              <li key={s.name}>
                {s.emoji} {s.quantity} × {s.name} · {kz(s.unitPrice * s.quantity)} · {s.deliveredAt ? `entregue ${when(s.deliveredAt)}` : "por levantar"}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Pagamentos">
        {o.payments.length ? (
          <ul className="space-y-1">
            {o.payments.map((p) => (
              <li key={p.id}>
                {METHOD[p.method]} · {kz(p.amount)} · <span className="text-muted">{p.status}</span> · {when(p.confirmedAt ?? p.createdAt)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Sem pagamentos.</p>
        )}
      </Section>

      {o.refunds.length > 0 && (
        <Section title="Reembolsos">
          <ul className="space-y-1">
            {o.refunds.map((r) => (
              <li key={r.id}>
                {kz(r.amount)} · {r.destination === "ACCOUNT_CREDIT" ? "crédito em conta" : "método original"} · <span className="text-muted">{r.status}</span> · {r.reason}
                {r.requestedBy && <span className="text-muted"> · pedido por {r.requestedBy}</span>}
                {r.approvedBy && <span className="text-muted"> · aprovado por {r.approvedBy}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {o.scans.length > 0 && (
        <Section title="Leituras do QR">
          <ul className="space-y-1">
            {o.scans.map((s) => (
              <li key={s.id}>
                {when(s.scannedAt)} · {s.post} · {s.staff} · {s.result}
                {s.admitted ? ` · ${s.admitted} entradas` : ""}
                {s.offline && " · offline"}
                {s.conflict && <Tag tone="ml-1 bg-warn/20 text-warn">conflito</Tag>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Auditoria">
        {o.audit.length ? (
          <ul className="space-y-1">
            {o.audit.map((a) => (
              <li key={a.id}>
                {when(a.createdAt)} · <strong>{ACTION[a.action] ?? a.action}</strong> · {a.actor}
                {a.reason && <span className="text-muted"> · “{a.reason}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Sem acções da equipa.</p>
        )}
      </Section>
    </div>
  );
}

/** RN-46: motivo obrigatório; acima de 50.000 Kz a bilheteira só pede aprovação. */
function RefundForm({ order, onDone, onCancel }: { order: OrderDetail; onDone: (msg: string) => void; onCancel: () => void }) {
  const { api, user } = useAuth();
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(String(order.total));
  const [destination, setDestination] = useState<"ORIGINAL_METHOD" | "ACCOUNT_CREDIT">("ORIGINAL_METHOD");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = Number(amount) || 0;
  const needsApproval = user?.role === "BOX_OFFICE" && value > 50_000;
  const cashOrTpa = order.payments.some((p) => p.status === "SUCCEEDED" && (p.method === "CASH" || p.method === "TPA"));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ status: string }>(`/admin/orders/${order.id}/refund`, {
        body: { reason, amount: value === order.total ? undefined : value, destination: order.customer ? destination : undefined },
      });
      onDone(
        res.status === "PENDING_APPROVAL"
          ? "Pedido de reembolso enviado a um gestor para aprovação."
          : `Pedido cancelado. ${destination === "ACCOUNT_CREDIT" && order.customer ? "Valor devolvido em crédito na conta do cliente." : cashOrTpa ? `Devolve ${kz(value)} ao cliente no balcão.` : "Reembolso enviado pelo método original."}`,
      );
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-danger/50 bg-danger/5 p-4">
      <h3 className="text-base">Cancelar e reembolsar</h3>
      <Field label="Motivo (obrigatório)">
        <textarea required minLength={3} className="field min-h-20 py-2" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Valor a devolver (Kz)" hint={`Total pago: ${kz(order.total)}`}>
          <input inputMode="numeric" className="field" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} />
        </Field>
        {order.customer && (
          <Field label="Devolver em">
            <select className="field" value={destination} onChange={(e) => setDestination(e.target.value as typeof destination)}>
              <option value="ORIGINAL_METHOD">Método original</option>
              <option value="ACCOUNT_CREDIT">Crédito na conta do cliente</option>
            </select>
          </Field>
        )}
      </div>
      {needsApproval && <p className="text-xs text-warn">Acima de 50.000 Kz: fica à espera da aprovação de um gestor (RN-46).</p>}
      <ErrorNote>{error}</ErrorNote>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || reason.trim().length < 3 || value > order.total}>
          {busy ? "A processar…" : needsApproval ? "Pedir aprovação" : "Confirmar cancelamento"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Voltar
        </button>
      </div>
    </form>
  );
}

const Info = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-xs text-muted uppercase">{label}</dt>
    <dd className="mt-0.5">{children}</dd>
  </div>
);

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section>
    <h3 className="mb-2 border-b border-line pb-1 text-sm">{title}</h3>
    {children}
  </section>
);
