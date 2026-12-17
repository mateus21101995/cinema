"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { ApiError, messageOf } from "@/lib/client-api";
import { kz } from "@/lib/format";
import type { OrderStatus } from "@/lib/types";
import type { Channel, Method } from "./types";

// --- textos ------------------------------------------------------------------

export const STATUS: Record<OrderStatus, { label: string; tone: string }> = {
  PENDING: { label: "Pendente", tone: "bg-warn/15 text-warn" },
  AWAITING_PAYMENT: { label: "Aguarda pagamento", tone: "bg-warn/15 text-warn" },
  PAID: { label: "Pago", tone: "bg-ok/15 text-ok" },
  ISSUED: { label: "Emitido", tone: "bg-ok/15 text-ok" },
  EXPIRED: { label: "Expirado", tone: "bg-white/10 text-slate-300" },
  FAILED: { label: "Falhado", tone: "bg-danger/20 text-red-200" },
  CANCELLED: { label: "Cancelado", tone: "bg-danger/20 text-red-200" },
  REFUNDED: { label: "Reembolsado", tone: "bg-vip/30 text-purple-200" },
  PARTIALLY_REFUNDED: { label: "Reembolso parcial", tone: "bg-vip/30 text-purple-200" },
};

export const CHANNEL: Record<Channel, string> = { ONLINE: "Online", BOX_OFFICE: "Bilheteira" };

export const METHOD: Record<Method, string> = {
  MULTICAIXA_EXPRESS: "Multicaixa Express",
  MULTICAIXA_REFERENCE: "Referência Multicaixa",
  CARD: "Cartão",
  WALLET: "Carteira móvel",
  CASH: "Dinheiro",
  TPA: "TPA",
  CREDIT: "Crédito em conta",
  POINTS: "Pontos Cinema Fã",
};

export const ACTION: Record<string, string> = {
  "box-office.sale": "Venda ao balcão",
  "box-office.reservation-paid": "Reserva paga ao balcão",
  "ticket.printed": "Bilhete impresso",
  "ticket.resent": "Bilhete reenviado",
  "refund.requested": "Reembolso pedido (aprovação)",
  "refund.approved": "Reembolso aprovado",
  "refund.rejected": "Reembolso recusado",
  "order.cancel.staff": "Cancelado por funcionário",
  "order.cancel.customer": "Cancelado pelo cliente",
  "order.cancel.session_cancelled": "Sessão cancelada",
  "customer.blocked": "Cliente bloqueado",
  "customer.unblocked": "Cliente desbloqueado",
  "user.created": "Funcionário criado",
  "user.updated": "Funcionário alterado",
  "user.pin-reset": "PIN reposto",
  "user.activated": "Funcionário activado",
  "user.deactivated": "Funcionário desactivado",
  "user.unlocked": "Conta desbloqueada",
  "report.exported": "Relatório exportado",
};

const dt = new Intl.DateTimeFormat("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Luanda" });
const dtYear = new Intl.DateTimeFormat("pt-PT", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Luanda" });
/** "17 dez, 14:05" (Luanda). Com `year` para datas antigas. */
export const when = (iso: string | null | undefined, year = false) => (iso ? (year ? dtYear : dt).format(new Date(iso)).replace(/\./g, "") : "—");
export const num = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ".");
export { kz };

// --- dados -------------------------------------------------------------------

/** Carrega dados da API com o token da sessão; `reload` volta a pedir. */
export function useApiData<T>(path: string | null) {
  const { api } = useAuth();
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: Boolean(path) });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- indicador de carregamento ao mudar de filtros
    setState((s) => ({ ...s, loading: true, error: null }));
    api<T>(path)
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((e) => alive && setState((s) => ({ data: s.data, error: messageOf(e), loading: false })));
    return () => {
      alive = false;
    };
  }, [api, path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Constrói "?a=1&b=2" sem os valores vazios. */
export const query = (params: Record<string, string | number | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
};

/** Descarrega um ficheiro protegido (CSV, PDF): fetch com o token e um blob. */
export async function downloadFile(token: string | null, path: string, filename: string, target?: Window | null) {
  const res = await fetch(`/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.code ?? "UNKNOWN", data?.message ?? "Não foi possível descarregar o ficheiro.", res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  if (target) {
    target.location.href = url;
  } else {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Igual a downloadFile, mas renova a sessão antes (o token pode ter expirado). Para abrir num
 * separador (ex.: imprimir o bilhete), passa uma janela aberta no clique (evita o bloqueio de pop-ups).
 */
export function useDownload() {
  const { api, token } = useAuth();
  return useCallback(
    async (path: string, filename: string, target?: Window | null) => {
      await api("/auth/me").catch(() => undefined);
      await downloadFile(token(), path, filename, target);
    },
    [api, token],
  );
}

// --- peças -------------------------------------------------------------------

export function PageTitle({ title, children, lead }: { title: string; lead?: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl">{title}</h1>
        {lead && <p className="mt-1 text-sm text-muted">{lead}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export const StatusBadge = ({ status }: { status: OrderStatus }) => (
  <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS[status].tone}`}>{STATUS[status].label}</span>
);

export const Tag = ({ children, tone = "bg-white/10 text-slate-200" }: { children: React.ReactNode; tone?: string }) => (
  <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${tone}`}>{children}</span>
);

export const ErrorNote = ({ children }: { children: React.ReactNode }) =>
  children ? (
    <p role="alert" className="rounded-xl bg-danger/20 px-3 py-2 text-sm text-red-100">
      {children}
    </p>
  ) : null;

export const OkNote = ({ children }: { children: React.ReactNode }) =>
  children ? (
    <p role="status" className="rounded-xl bg-ok/15 px-3 py-2 text-sm text-lime-100">
      {children}
    </p>
  ) : null;

export const Empty = ({ children }: { children: React.ReactNode }) => <p className="px-4 py-10 text-center text-sm text-muted">{children}</p>;

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Páginas" className="flex items-center justify-between gap-3 px-1 pt-3 text-sm text-muted">
      <span>
        {num(total)} resultado{total === 1 ? "" : "s"}
      </span>
      <span className="flex items-center gap-2">
        <button className="btn min-h-9 px-3" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Anterior
        </button>
        <span aria-live="polite">
          {page} de {pages}
        </span>
        <button className="btn min-h-9 px-3" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Seguinte
        </button>
      </span>
    </nav>
  );
}

/** Janela modal acessível (<dialog>: foco preso e Esc fecha). */
export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className={`m-auto w-[calc(100%-2rem)] ${wide ? "max-w-3xl" : "max-w-lg"} rounded-2xl border border-line bg-card p-0 text-slate-100 backdrop:bg-black/70`}
    >
      {open && (
        <div className="p-5 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-lg">{title}</h2>
            <button className="btn min-h-9 px-3" onClick={onClose} aria-label="Fechar">
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Campo com etiqueta por cima. */
export function Field({ label, children, hint, className = "" }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <label className={`block text-sm text-muted ${className}`}>
      {label}
      <span className="mt-1 block text-slate-100">{children}</span>
      {hint && <span className="mt-1 block text-xs">{hint}</span>}
    </label>
  );
}

/** Tabela com cabeçalho fixo e deslocamento horizontal em ecrãs estreitos. */
export function Table({ head, children, caption }: { head: React.ReactNode; children: React.ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b border-line text-xs text-muted uppercase">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-line/60">{children}</tbody>
      </table>
    </div>
  );
}

export const Th = ({ children, right }: { children?: React.ReactNode; right?: boolean }) => (
  <th scope="col" className={`px-3 py-2 font-semibold ${right ? "text-right" : ""}`}>
    {children}
  </th>
);
export const Td = ({ children, right, className = "" }: { children?: React.ReactNode; right?: boolean; className?: string }) => (
  <td className={`px-3 py-2.5 align-top ${right ? "text-right tabular-nums" : ""} ${className}`}>{children}</td>
);

/** Datas "AAAA-MM-DD" (Luanda) para os filtros de período. */
export const isoDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
export const daysAgo = (n: number) => isoDay(new Date(Date.now() - n * 86_400_000));
