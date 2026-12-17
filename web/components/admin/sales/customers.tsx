"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { OrderDetailView } from "./orders";
import type { CustomerDetail, CustomerRow, Page } from "./types";
import { CHANNEL, Empty, ErrorNote, Field, kz, Modal, num, OkNote, PageTitle, Pager, query, StatusBadge, Table, Td, Th, Tag, useApiData, when } from "./ui";

const POINTS_REASON: Record<string, string> = {
  EARN: "Ganhos",
  REDEEM: "Usados",
  EARN_REVERSED: "Retirados (reembolso)",
  REDEEM_RETURNED: "Devolvidos (reembolso)",
  EXPIRED: "Expirados",
};

/** Clientes / Cinema Fã: lista, histórico, pontos, crédito e bloqueio. */
export function CustomersPage() {
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useApiData<Page<CustomerRow>>(`/admin/customers${query({ q, state, page })}`);
  const { user } = useAuth();

  return (
    <div>
      <PageTitle title="Clientes e Cinema Fã" lead={user?.role === "ADMIN" ? "Todos os clientes com conta." : "Clientes com compras no teu cinema."} />
      <form
        className="panel mb-4 flex flex-wrap items-end gap-3 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(text.trim());
          setPage(1);
        }}
      >
        <Field label="Nome, email ou telemóvel" className="min-w-56 flex-1">
          <input className="field min-h-10" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label="Estado">
          <select
            className="field min-h-10 w-auto"
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Todos</option>
            <option value="active">Activos</option>
            <option value="blocked">Bloqueados</option>
          </select>
        </Field>
        <button className="btn btn-primary min-h-10">Pesquisar</button>
      </form>
      <ErrorNote>{list.error}</ErrorNote>
      <section className="panel p-2">
        {!list.data ? (
          <Loading className="h-48" />
        ) : list.data.items.length ? (
          <>
            <Table
              caption="Clientes"
              head={
                <>
                  <Th>Cliente</Th>
                  <Th>Contacto</Th>
                  <Th right>Pedidos</Th>
                  <Th right>Pontos</Th>
                  <Th right>Crédito</Th>
                  <Th>Estado</Th>
                </>
              }
            >
              {list.data.items.map((c) => (
                <tr key={c.id} className="hover:bg-white/5">
                  <Td>
                    <button className="font-semibold text-zap hover:underline" onClick={() => setOpenId(c.id)}>
                      {c.name}
                    </button>
                    <span className="block text-xs text-muted">desde {when(c.createdAt, true)}</span>
                  </Td>
                  <Td>
                    {c.email}
                    <span className="block text-xs text-muted">{c.phone ?? "—"}</span>
                  </Td>
                  <Td right>{num(c.orders)}</Td>
                  <Td right>{num(c.points)}</Td>
                  <Td right>{kz(c.credit)}</Td>
                  <Td>{c.blockedAt ? <Tag tone="bg-danger/20 text-red-200">Bloqueado</Tag> : <Tag tone="bg-ok/15 text-ok">Activo</Tag>}</Td>
                </tr>
              ))}
            </Table>
            <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        ) : (
          <Empty>Nenhum cliente encontrado.</Empty>
        )}
      </section>
      <Modal open={openId !== null} title="Cliente" onClose={() => setOpenId(null)} wide>
        {openId && <CustomerView id={openId} onChanged={list.reload} />}
      </Modal>
    </div>
  );
}

function CustomerView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { api } = useAuth();
  const { data: c, error, reload } = useApiData<CustomerDetail>(`/admin/customers/${id}`);
  const [reason, setReason] = useState("");
  const [blocking, setBlocking] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [order, setOrder] = useState<string | null>(null);

  if (!c) return error ? <ErrorNote>{error}</ErrorNote> : <Loading className="h-64" />;
  if (order)
    return (
      <div>
        <button className="btn mb-4 min-h-9" onClick={() => setOrder(null)}>
          ← Voltar ao cliente
        </button>
        <OrderDetailView id={order} />
      </div>
    );

  async function setBlocked(block: boolean) {
    setMsg({});
    try {
      await api(`/admin/customers/${id}/${block ? "block" : "unblock"}`, { body: block ? { reason } : {} });
      setMsg({ ok: block ? "Conta bloqueada. As sessões abertas do cliente terminaram." : "Conta desbloqueada." });
      setBlocking(false);
      setReason("");
      reload();
      onChanged();
    } catch (e) {
      setMsg({ error: messageOf(e) });
    }
  }

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xl font-bold">{c.name}</p>
          <p className="text-muted">
            {c.email} · {c.phone ?? "sem telemóvel"} · cliente desde {when(c.createdAt, true)}
          </p>
        </div>
        {c.blockedAt ? <Tag tone="bg-danger/20 text-red-200">Bloqueado desde {when(c.blockedAt)}</Tag> : <Tag tone="bg-ok/15 text-ok">Activo</Tag>}
      </div>
      <OkNote>{msg.ok}</OkNote>
      <ErrorNote>{msg.error}</ErrorNote>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Box label="Pontos" value={num(c.points.points)} note={`valem ${kz(c.points.valueKz)}`} />
        <Box label="Nível" value={c.points.level} note={`${num(c.points.earnedLast12Months)} pts em 12 meses`} />
        <Box label="Expiram em 30 dias" value={num(c.points.expiringIn30Days)} />
        <Box label="Crédito" value={kz(c.credit)} />
      </div>

      {c.blockedAt ? (
        <div className="rounded-xl border border-line p-3">
          {c.blockReason && <p className="mb-2">Motivo: {c.blockReason}</p>}
          <button className="btn" onClick={() => void setBlocked(false)}>
            Desbloquear conta
          </button>
        </div>
      ) : blocking ? (
        <form
          className="space-y-2 rounded-xl border border-danger/50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void setBlocked(true);
          }}
        >
          <Field label="Motivo do bloqueio (obrigatório)">
            <input className="field" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} autoFocus />
          </Field>
          <p className="text-xs text-muted">O cliente deixa de conseguir entrar e as sessões abertas terminam.</p>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={reason.trim().length < 3}>
              Bloquear
            </button>
            <button type="button" className="btn" onClick={() => setBlocking(false)}>
              Voltar
            </button>
          </div>
        </form>
      ) : (
        <button className="btn border-danger/60 text-red-200" onClick={() => setBlocking(true)}>
          Bloquear conta
        </button>
      )}

      <section>
        <h3 className="mb-2 border-b border-line pb-1 text-sm">Pedidos ({c.orders.length})</h3>
        {c.orders.length ? (
          <ul className="space-y-1">
            {c.orders.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/5 px-3 py-1.5">
                <span>
                  <button className="font-mono font-semibold text-zap hover:underline" onClick={() => setOrder(o.id)}>
                    {o.code}
                  </button>{" "}
                  {o.movie} <span className="text-muted">· {when(o.startsAt)} · {o.cinema} · {CHANNEL[o.channel]}</span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge status={o.status} /> {kz(o.total)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Sem pedidos.</p>
        )}
      </section>

      <section>
        <h3 className="mb-2 border-b border-line pb-1 text-sm">Movimentos de pontos</h3>
        {c.points.history.length ? (
          <ul className="space-y-1">
            {c.points.history.map((h) => (
              <li key={h.id} className="flex justify-between gap-2">
                <span>
                  {when(h.createdAt, true)} · {POINTS_REASON[h.reason] ?? h.reason}
                  {h.expiresAt && h.delta > 0 && <span className="text-muted"> · expiram {when(h.expiresAt, true)}</span>}
                </span>
                <strong className={h.delta >= 0 ? "text-ok" : "text-red-200"}>
                  {h.delta > 0 ? "+" : ""}
                  {num(h.delta)}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Sem movimentos.</p>
        )}
      </section>
    </div>
  );
}

const Box = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="rounded-xl bg-white/5 p-3">
    <p className="text-xs text-muted uppercase">{label}</p>
    <p className="font-display text-lg font-bold">{value}</p>
    {note && <p className="text-xs text-muted">{note}</p>}
  </div>
);
