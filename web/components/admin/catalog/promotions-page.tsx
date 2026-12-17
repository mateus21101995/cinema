"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { date, kz, time } from "@/lib/format";
import type { Format } from "@/lib/types";
import {
  type AdminCinema,
  Badge,
  ChipToggle,
  ConfirmDialog,
  Dialog,
  ErrorNotice,
  Field,
  FORMAT_LABEL,
  FORMATS,
  fromLocalInput,
  Notice,
  type Page,
  PageHeader,
  Pager,
  toLocalInput,
  useAction,
  useAdminData,
  useCinemas,
} from "./kit";
import type { AdminMovie } from "./movies-page";

type State = "active" | "scheduled" | "ended";
const STATE: Record<State, { label: string; tone: "ok" | "warn" | "line" }> = {
  active: { label: "Activa", tone: "ok" },
  scheduled: { label: "Agendada", tone: "warn" },
  ended: { label: "Terminada", tone: "line" },
};

interface AdminPromotion {
  id: string;
  code: string;
  kind: "PERCENT" | "FIXED";
  value: number;
  maxUses: number | null;
  maxPerUser: number | null;
  minTotal: number | null;
  validFrom: string;
  validTo: string;
  movieIds: string[];
  cinemaIds: string[];
  formats: Format[];
  usedCount: number;
  state: State;
  editable: boolean;
}

const when = (iso: string) => `${date(iso)}, ${time(iso)}`;
const discount = (p: Pick<AdminPromotion, "kind" | "value">) => (p.kind === "PERCENT" ? `${p.value}%` : kz(p.value));

/** Códigos promocionais (RN-24, RN-25). O gestor cria e altera só os do seu cinema. */
export function PromotionsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const cinemas = useCinemas();
  const movies = useAdminData<Page<AdminMovie>>("/admin/movies?pageSize=200");
  const [q, setQ] = useState("");
  const [state, setState] = useState<"" | State>("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminPromotion | "new" | null>(null);
  const [removing, setRemoving] = useState<AdminPromotion | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const del = useAction();

  const params = new URLSearchParams({ page: String(page), pageSize: "50" });
  if (q.trim()) params.set("q", q.trim());
  if (state) params.set("state", state);
  const { data, error, reload } = useAdminData<Page<AdminPromotion>>(`/admin/promotions?${params}`);

  const cinemaName = (id: string) => cinemas.data?.find((c) => c.id === id)?.name ?? "cinema";
  const movieName = (id: string) => movies.data?.items.find((m) => m.id === id)?.title ?? "filme";
  const scope = (p: AdminPromotion) =>
    [
      p.cinemaIds.length ? p.cinemaIds.map(cinemaName).join(", ") : "Todos os cinemas",
      p.movieIds.length ? p.movieIds.map(movieName).join(", ") : "todos os filmes",
      p.formats.length ? p.formats.map((f) => FORMAT_LABEL[f]).join("/") : "todos os formatos",
    ].join(" · ");

  const done = (msg: string) => {
    setNotice(msg);
    reload();
  };

  return (
    <>
      <PageHeader
        title="Promoções"
        description={
          isAdmin
            ? "Códigos de desconto usados na compra. O desconto nunca leva o total abaixo da taxa de serviço (RN-25)."
            : "Códigos de desconto do teu cinema. Vês também as promoções gerais, mas só o administrador as altera."
        }
      >
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          Nova promoção
        </button>
      </PageHeader>

      <div className="panel mb-4 grid gap-3 p-3 sm:grid-cols-2">
        <Field label="Pesquisar">
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Código"
            className="field text-sm uppercase placeholder:normal-case"
          />
        </Field>
        <Field label="Estado">
          <select
            value={state}
            onChange={(e) => {
              setState(e.target.value as typeof state);
              setPage(1);
            }}
            className="field text-sm"
          >
            <option value="">Todas</option>
            <option value="active">Activas</option>
            <option value="scheduled">Agendadas</option>
            <option value="ended">Terminadas</option>
          </select>
        </Field>
      </div>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading className="h-48" />}
      {data && !data.items.length && <p className="text-muted">Não há promoções com estes filtros.</p>}

      {!!data?.items.length && (
        <ul className="panel divide-y divide-line">
          {data.items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
              <span className="w-36">
                <span className="font-mono font-semibold">{p.code}</span>
                <span className="block text-sm text-zap">−{discount(p)}</span>
              </span>
              <span className="min-w-56 flex-1 text-xs text-muted">
                <span className="block">
                  {when(p.validFrom)} → {when(p.validTo)}
                </span>
                <span className="block">{scope(p)}</span>
                {p.minTotal ? <span className="block">Mínimo {kz(p.minTotal)}</span> : null}
              </span>
              <span className="w-32 text-sm text-muted tabular-nums">
                {p.usedCount}
                {p.maxUses ? ` de ${p.maxUses}` : ""} usos
                <span className="block text-xs">{p.maxPerUser ? `${p.maxPerUser} por cliente` : "sem limite por cliente"}</span>
              </span>
              <Badge tone={STATE[p.state].tone}>{STATE[p.state].label}</Badge>
              <span className="ml-auto flex gap-1.5">
                {p.editable ? (
                  <>
                    <button className="btn min-h-9 px-3" onClick={() => setEditing(p)}>
                      Editar
                    </button>
                    {p.state !== "ended" && (
                      <button className="btn min-h-9 border-danger/60 px-3 text-red-300" onClick={() => setRemoving(p)}>
                        {p.usedCount ? "Terminar" : "Apagar"}
                      </button>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-muted">Geral: só o administrador altera</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && <Pager page={data.page} total={data.total} pageSize={data.pageSize} onPage={setPage} />}

      {editing && (
        <PromotionForm
          promo={editing === "new" ? null : editing}
          isAdmin={isAdmin}
          cinemas={cinemas.data ?? []}
          movies={movies.data?.items ?? []}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            done(msg);
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          open
          title={removing.usedCount ? `Terminar ${removing.code}?` : `Apagar ${removing.code}?`}
          message={
            removing.usedCount ? (
              <p>O código já foi usado {removing.usedCount} vezes, por isso fica no histórico: termina agora e deixa de ser aceite.</p>
            ) : (
              <p>O código nunca foi usado e vai ser apagado.</p>
            )
          }
          confirmLabel={removing.usedCount ? "Terminar" : "Apagar"}
          pending={del.pending}
          error={del.error}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const r = await del.run<{ deleted: boolean }>(`/admin/promotions/${removing.id}`, { method: "DELETE" });
            if (!r) return;
            setRemoving(null);
            done(r.deleted ? `${removing.code} foi apagado.` : `${removing.code} terminou.`);
          }}
        />
      )}
    </>
  );
}

function PromotionForm({
  promo,
  isAdmin,
  cinemas,
  movies,
  onClose,
  onSaved,
}: {
  promo: AdminPromotion | null;
  isAdmin: boolean;
  cinemas: AdminCinema[];
  movies: AdminMovie[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const now = new Date();
  const [form, setForm] = useState({
    code: promo?.code ?? "",
    kind: promo?.kind ?? ("PERCENT" as AdminPromotion["kind"]),
    value: promo ? String(promo.value) : "",
    maxUses: promo?.maxUses != null ? String(promo.maxUses) : "",
    maxPerUser: promo ? (promo.maxPerUser != null ? String(promo.maxPerUser) : "") : "1",
    minTotal: promo?.minTotal != null ? String(promo.minTotal) : "",
    validFrom: toLocalInput(promo?.validFrom ?? now),
    validTo: toLocalInput(promo?.validTo ?? new Date(now.getTime() + 30 * 86_400_000)),
    movieIds: promo?.movieIds ?? [],
    cinemaIds: promo?.cinemaIds ?? [],
    formats: promo?.formats ?? [],
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const { run, pending, error } = useAction();
  const optional = (v: string) => (v === "" ? null : Number(v));
  const used = promo?.usedCount ?? 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      code: form.code.trim().toUpperCase(),
      kind: form.kind,
      value: Number(form.value),
      maxUses: optional(form.maxUses),
      maxPerUser: optional(form.maxPerUser),
      minTotal: optional(form.minTotal),
      validFrom: fromLocalInput(form.validFrom),
      validTo: fromLocalInput(form.validTo),
      movieIds: form.movieIds,
      formats: form.formats,
      // O gestor não escolhe: a API põe o cinema dele.
      ...(isAdmin ? { cinemaIds: form.cinemaIds } : {}),
    };
    const saved = await run<{ code: string }>(promo ? `/admin/promotions/${promo.id}` : "/admin/promotions", { method: promo ? "PATCH" : "POST", body });
    if (saved) onSaved(promo ? `${saved.code} foi actualizado.` : `${saved.code} foi criado.`);
  }

  return (
    <Dialog open title={promo ? `Editar: ${promo.code}` : "Nova promoção"} onClose={onClose} wide>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Código" hint={used ? "Já foi usado: não pode mudar." : "3 a 40 letras, números, - ou _"}>
          <input
            value={form.code}
            onChange={set("code")}
            required
            pattern="[A-Za-z0-9_\-]{3,40}"
            disabled={!!used}
            className="field font-mono uppercase"
            placeholder="CINEMAFAN10"
          />
        </Field>
        <Field label="Tipo de desconto">
          <select value={form.kind} onChange={set("kind")} className="field">
            <option value="PERCENT">Percentagem</option>
            <option value="FIXED">Valor fixo (Kz)</option>
          </select>
        </Field>
        <Field label={form.kind === "PERCENT" ? "Desconto (%)" : "Desconto (Kz)"}>
          <input type="number" min={1} max={form.kind === "PERCENT" ? 100 : 1_000_000} value={form.value} onChange={set("value")} required className="field" />
        </Field>
        <Field label="Início">
          <input type="datetime-local" value={form.validFrom} onChange={set("validFrom")} required className="field" />
        </Field>
        <Field label="Fim">
          <input type="datetime-local" value={form.validTo} min={form.validFrom} onChange={set("validTo")} required className="field" />
        </Field>
        <Field label="Valor mínimo (Kz, opcional)" hint="Bilhetes e snacks.">
          <input type="number" min={0} value={form.minTotal} onChange={set("minTotal")} className="field" />
        </Field>
        <Field label="Limite total de usos" hint={used ? `Vazio = sem limite. Já usado ${used} vezes.` : "Vazio = sem limite."}>
          <input type="number" min={Math.max(1, used)} value={form.maxUses} onChange={set("maxUses")} className="field" />
        </Field>
        <Field label="Usos por cliente" hint="Por email ou telemóvel. Vazio = sem limite.">
          <input type="number" min={1} value={form.maxPerUser} onChange={set("maxPerUser")} className="field" />
        </Field>
        <div className="lg:col-span-1">
          <ChipToggle label="Formatos (nenhum = todos)" options={FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))} value={form.formats} onChange={(formats) => setForm((f) => ({ ...f, formats }))} />
        </div>
        {isAdmin && (
          <div className="sm:col-span-2 lg:col-span-3">
            <ChipToggle label="Cinemas (nenhum = todos)" options={cinemas.map((c) => ({ value: c.id, label: c.name }))} value={form.cinemaIds} onChange={(cinemaIds) => setForm((f) => ({ ...f, cinemaIds }))} />
          </div>
        )}
        <fieldset className="sm:col-span-2 lg:col-span-3">
          <legend className="text-sm text-muted">Filmes (nenhum = todos) · {form.movieIds.length} escolhidos</legend>
          <div className="mt-1 grid max-h-48 gap-1 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2 lg:grid-cols-3">
            {movies.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-zap"
                  checked={form.movieIds.includes(m.id)}
                  onChange={(e) => setForm((f) => ({ ...f, movieIds: e.target.checked ? [...f.movieIds, m.id] : f.movieIds.filter((id) => id !== m.id) }))}
                />
                <span className={m.active ? "" : "text-muted"}>{m.title}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <ErrorNotice error={error} className="sm:col-span-2 lg:col-span-3" />
        <div className="flex justify-end gap-2 sm:col-span-2 lg:col-span-3">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button disabled={pending} className="btn btn-primary">
            {pending ? "A gravar…" : "Gravar"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
