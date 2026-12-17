"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { CinemaSelect } from "./filters";
import { OrderDetailView } from "./orders";
import type { Page, RefundRow } from "./types";
import { Empty, ErrorNote, kz, METHOD, Modal, OkNote, PageTitle, Pager, query, Table, Td, Th, Tag, useApiData, when } from "./ui";

const REFUND_STATUS: Record<RefundRow["status"], { label: string; tone: string }> = {
  PENDING_APPROVAL: { label: "Por aprovar", tone: "bg-warn/15 text-warn" },
  APPROVED: { label: "Aprovado, a processar", tone: "bg-zap/15 text-zap" },
  DONE: { label: "Concluído", tone: "bg-ok/15 text-ok" },
  REJECTED: { label: "Recusado", tone: "bg-danger/20 text-red-200" },
};

/** Reembolsos: fila de aprovação dos gestores (RN-46) e histórico. */
export function RefundsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"PENDING_APPROVAL" | "">("PENDING_APPROVAL");
  const [cinemaId, setCinemaId] = useState("");
  const [page, setPage] = useState(1);
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const list = useApiData<Page<RefundRow> & { pending: number }>(`/admin/refunds${query({ status: tab, cinemaId, page })}`);
  const canDecide = user?.role === "MANAGER" || user?.role === "ADMIN";

  return (
    <div>
      <PageTitle title="Reembolsos" lead="Reembolsos acima de 50.000 Kz pedidos pela bilheteira precisam da aprovação de um gestor.">
        <CinemaSelect value={cinemaId} onChange={setCinemaId} />
      </PageTitle>
      <div role="tablist" aria-label="Vista" className="mb-4 flex gap-2">
        {(
          [
            ["PENDING_APPROVAL", `Por aprovar${list.data && tab === "PENDING_APPROVAL" ? ` (${list.data.total})` : ""}`],
            ["", "Histórico"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value || "all"}
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
            className={`chip ${tab === value ? "border-zap text-zap" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mb-3 space-y-2">
        <OkNote>{msg.ok}</OkNote>
        <ErrorNote>{msg.error ?? list.error}</ErrorNote>
      </div>
      <section className="panel p-2">
        {!list.data ? (
          <Loading className="h-48" />
        ) : list.data.items.length ? (
          <>
            <Table
              caption="Reembolsos"
              head={
                <>
                  <Th>Pedido</Th>
                  <Th>Motivo</Th>
                  <Th>Pedido por</Th>
                  <Th right>Valor</Th>
                  <Th>{tab ? "Decisão" : "Estado"}</Th>
                </>
              }
            >
              {list.data.items.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <button className="font-mono font-semibold text-zap hover:underline" onClick={() => setOpenOrder(r.order.id)}>
                      {r.order.code}
                    </button>
                    <span className="block text-xs text-muted">
                      {r.order.movie} · {when(r.order.startsAt)}
                    </span>
                    <span className="block text-xs text-muted">{r.order.cinema}</span>
                  </Td>
                  <Td className="max-w-64">{r.reason}</Td>
                  <Td>
                    {r.requestedBy}
                    <span className="block text-xs text-muted">{when(r.createdAt)}</span>
                  </Td>
                  <Td right>
                    <strong>{kz(r.amount)}</strong>
                    <span className="block text-xs text-muted">
                      {r.destination === "ACCOUNT_CREDIT" ? "Crédito em conta" : r.method ? METHOD[r.method] : "Método original"}
                    </span>
                  </Td>
                  <Td>
                    {r.status === "PENDING_APPROVAL" && canDecide ? (
                      <Decision
                        refund={r}
                        onDone={(text, ok) => {
                          setMsg(ok ? { ok: text } : { error: text });
                          list.reload();
                        }}
                      />
                    ) : (
                      <>
                        <Tag tone={REFUND_STATUS[r.status].tone}>{REFUND_STATUS[r.status].label}</Tag>
                        {r.approvedBy && <span className="mt-1 block text-xs text-muted">por {r.approvedBy}</span>}
                      </>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        ) : (
          <Empty>{tab ? "Não há reembolsos à espera de aprovação." : "Ainda não há reembolsos."}</Empty>
        )}
      </section>
      <Modal open={openOrder !== null} title="Pedido" onClose={() => setOpenOrder(null)} wide>
        {openOrder && <OrderDetailView id={openOrder} onChanged={list.reload} />}
      </Modal>
    </div>
  );
}

function Decision({ refund, onDone }: { refund: RefundRow; onDone: (msg: string, ok: boolean) => void }) {
  const { api } = useAuth();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function decide(approve: boolean) {
    setBusy(true);
    try {
      await api(`/admin/refunds/${refund.id}/decision`, { body: { approve, note: note || undefined } });
      onDone(approve ? `Reembolso de ${kz(refund.amount)} aprovado (${refund.order.code}).` : `Reembolso recusado (${refund.order.code}).`, true);
    } catch (e) {
      onDone(messageOf(e), false);
    } finally {
      setBusy(false);
    }
  }

  if (rejecting) {
    return (
      <div className="flex min-w-56 flex-col gap-2">
        <label className="sr-only" htmlFor={`note-${refund.id}`}>
          Motivo da recusa
        </label>
        <input id={`note-${refund.id}`} className="field min-h-9" placeholder="Motivo da recusa" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        <div className="flex gap-2">
          <button className="btn min-h-9 px-3" disabled={busy || note.trim().length < 3} onClick={() => void decide(false)}>
            Recusar
          </button>
          <button className="btn min-h-9 px-3" onClick={() => setRejecting(false)}>
            Voltar
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <button className="btn btn-primary min-h-9 px-3" disabled={busy} onClick={() => void decide(true)}>
        Aprovar
      </button>
      <button className="btn min-h-9 px-3" disabled={busy} onClick={() => setRejecting(true)}>
        Recusar
      </button>
    </div>
  );
}
