"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { ApiError } from "@/lib/client-api";
import type { Format } from "@/lib/types";

/**
 * Peças comuns das páginas de programação e configuração do backoffice:
 * carregar dados, mensagens, caixas de diálogo e campos de formulário.
 */

export const FORMATS: Format[] = ["F2D", "F3D", "VIP"];
export const FORMAT_LABEL: Record<Format, string> = { F2D: "2D", F3D: "3D", VIP: "VIP" };
export const WEEKDAYS_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Texto do erro, com a lista de campos inválidos quando a API a devolve. */
export function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return "Ocorreu um erro. Tenta novamente.";
  const errors = error.details?.errors;
  if (error.code === "VALIDATION_ERROR" && Array.isArray(errors) && errors.length) {
    return `Verifica os dados: ${errors.slice(0, 4).join("; ")}.`;
  }
  return error.message;
}

/** GET à API com a sessão do backoffice. `path` null = não carrega. */
export function useAdminData<T>(path: string | null) {
  const { api } = useAuth();
  const [state, setState] = useState<{ data: T | null; error: string | null; path: string | null }>({ data: null, error: null, path: null });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    api<T>(path).then(
      (data) => alive && setState({ data, error: null, path }),
      (error) => alive && setState((s) => ({ ...s, error: errorText(error), path })),
    );
    return () => {
      alive = false;
    };
  }, [api, path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data: state.data, error: state.error, loading: state.path !== path, reload };
}

/** Executa uma acção (POST/PATCH/...) e guarda o erro e o estado "a gravar". */
export function useAction() {
  const { api } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(
    async <T,>(path: string, options: Parameters<typeof api>[1]): Promise<T | null> => {
      setPending(true);
      setError(null);
      try {
        return await api<T>(path, options);
      } catch (e) {
        setError(e);
        return null;
      } finally {
        setPending(false);
      }
    },
    [api],
  );
  return { run, pending, error, setError };
}

export function PageHeader({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

const TONE = {
  error: "bg-danger/20 text-red-100 border-danger/40",
  ok: "bg-ok/15 text-lime-100 border-ok/40",
  warn: "bg-warn/10 text-yellow-100 border-warn/40",
  info: "bg-zap/10 text-sky-100 border-zap/30",
};

export function Notice({ tone = "info", children, className = "" }: { tone?: keyof typeof TONE; children: React.ReactNode; className?: string }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-xl border px-3 py-2 text-sm ${TONE[tone]} ${className}`}>
      {children}
    </div>
  );
}

/** Erro de uma acção; mostra também os conflitos ou problemas que a API enviar. */
export function ErrorNotice({ error, className = "" }: { error: unknown; className?: string }) {
  if (!error) return null;
  const problems = error instanceof ApiError && Array.isArray(error.details?.problems) ? (error.details.problems as { message: string }[]) : [];
  return (
    <Notice tone="error" className={className}>
      <p>{errorText(error)}</p>
      {problems.length > 1 && (
        <ul className="mt-1 list-disc pl-5">
          {problems.slice(0, 8).map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      )}
    </Notice>
  );
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block text-sm text-muted ${className}`}>
      {label}
      <div className="mt-1 text-slate-100">{children}</div>
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Badge({ tone = "line", children }: { tone?: "line" | "zap" | "ok" | "warn" | "danger" | "vip"; children: React.ReactNode }) {
  const tones = {
    line: "border-line text-muted",
    zap: "border-zap/50 text-zap",
    ok: "border-ok/50 text-ok",
    warn: "border-warn/50 text-warn",
    danger: "border-danger/60 text-red-300",
    vip: "border-vip text-fuchsia-300",
  };
  return <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tones[tone]}`}>{children}</span>;
}

/** Caixa de diálogo nativa: prende o foco, fecha com Esc e devolve o foco ao fechar. */
export function Dialog({
  open,
  title,
  onClose,
  children,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={`m-auto w-[calc(100%-1rem)] ${wide ? "max-w-4xl" : "max-w-xl"} rounded-2xl border border-line bg-card p-0 text-slate-100 backdrop:bg-black/70`}
    >
      {open && (
        <div className="max-h-[90dvh] overflow-y-auto p-5 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id={id} className="text-lg">
              {title}
            </h2>
            <button type="button" onClick={onClose} className="btn min-h-9 px-3" aria-label="Fechar">
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Confirmação antes de acções destrutivas; com `reason`, pede o motivo (obrigatório). */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  reason = false,
  danger = true,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  reason?: boolean;
  danger?: boolean;
  pending?: boolean;
  error?: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(text.trim());
        }}
      >
        <div className="text-sm text-slate-300">{message}</div>
        {reason && (
          <Field label="Motivo (obrigatório, fica na auditoria e é enviado aos clientes)" className="mt-4">
            <textarea value={text} onChange={(e) => setText(e.target.value)} required minLength={3} maxLength={500} rows={3} className="field py-2" />
          </Field>
        )}
        <ErrorNotice error={error} className="mt-4" />
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="btn">
            Voltar
          </button>
          <button disabled={pending || (reason && text.trim().length < 3)} className={`btn ${danger ? "border-danger bg-danger text-white hover:bg-danger/80" : "btn-primary"}`}>
            {pending ? "Aguarda…" : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Páginas" className="mt-4 flex items-center justify-center gap-3 text-sm">
      <button className="btn min-h-9" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Anterior
      </button>
      <span className="text-muted">
        Página {page} de {pages}
      </span>
      <button className="btn min-h-9" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Seguinte
      </button>
    </nav>
  );
}

/** Caixas de escolha (chips) para listas de valores, ex.: formatos. */
export function ChipToggle<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: { value: T; label: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="text-sm text-muted">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <label key={o.value} className="cursor-pointer">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={on}
                onChange={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
              />
              <span className="chip peer-checked:border-zap peer-checked:bg-zap/15 peer-checked:text-zap peer-focus-visible:outline-2 peer-focus-visible:outline-zap peer-disabled:opacity-50">
                {o.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// --- cinemas ---------------------------------------------------------------

export interface AdminRoom {
  id: string;
  name: string;
  formats: Format[];
  noSingleGap: boolean;
  capacity: number;
  cinemaId: string;
}

export interface AdminCinema {
  id: string;
  name: string;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  active: boolean;
  rooms: AdminRoom[];
}

/** Cinemas que o utilizador pode gerir (o gestor só vê o seu). */
export function useCinemas() {
  return useAdminData<AdminCinema[]>("/admin/cinemas");
}

/** Escolha do cinema: o gestor tem só um, e vê o nome em vez da lista. */
export function CinemaSelect({
  cinemas,
  value,
  onChange,
  allowAll = false,
  label = "Cinema",
}: {
  cinemas: AdminCinema[] | null;
  value: string;
  onChange: (id: string) => void;
  allowAll?: boolean;
  label?: string;
}) {
  if (cinemas && cinemas.length === 1 && !allowAll) {
    return (
      <div className="text-sm text-muted">
        {label}
        <p className="mt-1 flex min-h-11 items-center font-semibold text-slate-100">{cinemas[0].name}</p>
      </div>
    );
  }
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="field text-sm">
        {allowAll && <option value="">Todos os cinemas</option>}
        {(cinemas ?? []).map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.active ? "" : " (inactivo)"}
          </option>
        ))}
      </select>
    </Field>
  );
}

// --- datas -----------------------------------------------------------------

const LUANDA_MS = 3_600_000;

/** ISO → "AAAA-MM-DDTHH:mm" em Luanda, para <input type="datetime-local">. */
export const toLocalInput = (iso: string | Date) => new Date(new Date(iso).getTime() + LUANDA_MS).toISOString().slice(0, 16);
/** ISO → "AAAA-MM-DD" em Luanda. */
export const toDayInput = (iso: string | Date) => toLocalInput(iso).slice(0, 10);
/** "AAAA-MM-DD" daqui a n dias (Luanda). */
export const dayFromNow = (n: number) => toDayInput(new Date(Date.now() + n * 86_400_000));
/** "AAAA-MM-DDTHH:mm" de Luanda → ISO com fuso. */
export const fromLocalInput = (local: string) => `${local}:00+01:00`;
