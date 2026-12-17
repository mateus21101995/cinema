"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { kz } from "@/lib/format";
import { type AdminCinema, Badge, CinemaSelect, ConfirmDialog, Dialog, ErrorNotice, Field, Notice, PageHeader, useAction, useAdminData, useCinemas } from "./kit";

interface AdminSnack {
  id: string;
  cinemaId: string;
  cinemaName: string;
  name: string;
  description: string;
  emoji: string;
  price: number;
  dailyStock: number | null;
  active: boolean;
  usedToday: number;
  availableToday: number | null;
  sold: boolean;
}

/** Produtos e combos do bar, por cinema (cap. 3.5). */
export function SnacksPage() {
  const cinemas = useCinemas();
  const many = (cinemas.data?.length ?? 0) > 1;
  const [cinemaId, setCinemaId] = useState("");
  const [q, setQ] = useState("");
  const [active, setActive] = useState<"" | "true" | "false">("");
  const [editing, setEditing] = useState<AdminSnack | "new" | null>(null);
  const [removing, setRemoving] = useState<AdminSnack | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const del = useAction();

  const params = new URLSearchParams();
  if (cinemaId) params.set("cinemaId", cinemaId);
  if (q.trim()) params.set("q", q.trim());
  if (active) params.set("active", active);
  const { data, error, reload } = useAdminData<{ items: AdminSnack[] }>(`/admin/snacks?${params}`);

  const done = (msg: string) => {
    setNotice(msg);
    reload();
  };

  return (
    <>
      <PageHeader title="Bar e snacks" description="Produtos e combos de cada cinema. Com stock diário, o produto deixa de aparecer no site quando esgota nesse dia (RN-61).">
        <button className="btn btn-primary" disabled={!cinemas.data?.length} onClick={() => setEditing("new")}>
          Novo produto
        </button>
      </PageHeader>

      <div className="panel mb-4 grid gap-3 p-3 sm:grid-cols-3">
        <CinemaSelect cinemas={cinemas.data} value={cinemaId} onChange={setCinemaId} allowAll={many} />
        <Field label="Pesquisar">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do produto" className="field text-sm" />
        </Field>
        <Field label="Mostrar">
          <select value={active} onChange={(e) => setActive(e.target.value as typeof active)} className="field text-sm">
            <option value="">Todos</option>
            <option value="true">Activos</option>
            <option value="false">Desactivados</option>
          </select>
        </Field>
      </div>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      {(error || cinemas.error) && <Notice tone="error">{error || cinemas.error}</Notice>}
      {!data && !error && <Loading className="h-48" />}
      {data && !data.items.length && <p className="text-muted">Não há produtos com estes filtros.</p>}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data?.items.map((s) => (
          <li key={s.id} className={`panel flex gap-3 p-3 ${s.active ? "" : "opacity-70"}`}>
            <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-white/5 text-3xl" aria-hidden>
              {s.emoji}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline justify-between gap-2">
                <span className="truncate font-semibold">{s.name}</span>
                <span className="shrink-0 font-semibold tabular-nums">{kz(s.price)}</span>
              </p>
              {s.description && <p className="line-clamp-2 text-xs text-muted">{s.description}</p>}
              {many && !cinemaId && <p className="text-xs text-muted">{s.cinemaName}</p>}
              <div className="mt-2 flex flex-wrap gap-1">
                {!s.active && <Badge tone="danger">Desactivado</Badge>}
                {s.dailyStock === null ? (
                  <Badge>Sem limite diário</Badge>
                ) : (
                  <Badge tone={s.availableToday ? "line" : "warn"}>
                    {s.availableToday ? `Hoje: ${s.availableToday} de ${s.dailyStock}` : "Esgotado hoje"}
                  </Badge>
                )}
              </div>
              <div className="mt-2 flex gap-1.5">
                <button className="btn min-h-9 px-3" onClick={() => setEditing(s)}>
                  Editar
                </button>
                {(s.active || !s.sold) && (
                  <button className="btn min-h-9 px-3" onClick={() => setRemoving(s)}>
                    {s.sold ? "Desactivar" : "Apagar"}
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {editing && (
        <SnackForm
          snack={editing === "new" ? null : editing}
          cinemas={cinemas.data ?? []}
          defaultCinema={cinemaId || cinemas.data?.[0]?.id || ""}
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
          title={removing.sold ? "Desactivar produto?" : "Apagar produto?"}
          message={
            removing.sold ? (
              <p>“{removing.name}” já foi vendido, por isso fica no histórico: deixa de aparecer no site e na bilheteira.</p>
            ) : (
              <p>“{removing.name}” nunca foi vendido e vai ser apagado.</p>
            )
          }
          confirmLabel={removing.sold ? "Desactivar" : "Apagar"}
          pending={del.pending}
          error={del.error}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const r = await del.run<{ deleted: boolean }>(`/admin/snacks/${removing.id}`, { method: "DELETE" });
            if (!r) return;
            setRemoving(null);
            done(r.deleted ? `“${removing.name}” foi apagado.` : `“${removing.name}” foi desactivado.`);
          }}
        />
      )}
    </>
  );
}

function SnackForm({
  snack,
  cinemas,
  defaultCinema,
  onClose,
  onSaved,
}: {
  snack: AdminSnack | null;
  cinemas: AdminCinema[];
  defaultCinema: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [form, setForm] = useState({
    cinemaId: snack?.cinemaId ?? defaultCinema,
    name: snack?.name ?? "",
    description: snack?.description ?? "",
    emoji: snack?.emoji ?? "🍿",
    price: snack ? String(snack.price) : "",
    dailyStock: snack?.dailyStock != null ? String(snack.dailyStock) : "",
    active: snack?.active ?? true,
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const { run, pending, error } = useAction();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      name: form.name,
      description: form.description,
      emoji: form.emoji.trim(),
      price: Number(form.price),
      dailyStock: form.dailyStock === "" ? null : Number(form.dailyStock),
      active: form.active,
    };
    const saved = await run<{ name: string }>(snack ? `/admin/snacks/${snack.id}` : "/admin/snacks", {
      method: snack ? "PATCH" : "POST",
      body: snack ? body : { ...body, cinemaId: form.cinemaId },
    });
    if (saved) onSaved(snack ? `“${saved.name}” foi actualizado.` : `“${saved.name}” foi criado.`);
  }

  return (
    <Dialog open title={snack ? `Editar: ${snack.name}` : "Novo produto"} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[5rem_1fr]">
        {snack ? (
          <p className="text-sm text-muted sm:col-span-2">{snack.cinemaName}</p>
        ) : (
          <div className="sm:col-span-2">
            <CinemaSelect cinemas={cinemas} value={form.cinemaId} onChange={(cinemaId) => setForm((f) => ({ ...f, cinemaId }))} />
          </div>
        )}
        <Field label="Ícone">
          <input value={form.emoji} onChange={set("emoji")} maxLength={16} className="field text-center text-xl" />
        </Field>
        <Field label="Nome">
          <input value={form.name} onChange={set("name")} required minLength={2} maxLength={80} className="field" placeholder="Combo pipocas + refrigerante" />
        </Field>
        <Field label="Descrição (opcional)" hint="Num combo, diz o que inclui." className="sm:col-span-2">
          <textarea value={form.description} onChange={set("description")} maxLength={200} rows={2} className="field py-2" />
        </Field>
        <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
          <Field label="Preço (Kz)">
            <input type="number" min={0} max={1_000_000} value={form.price} onChange={set("price")} required className="field" />
          </Field>
          <Field label="Stock diário (opcional)" hint="Vazio = sem limite.">
            <input type="number" min={0} max={100_000} value={form.dailyStock} onChange={set("dailyStock")} className="field" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={form.active} onChange={set("active")} className="size-5 accent-zap" />
          Activo (desactivado não aparece no site nem na bilheteira)
        </label>
        <ErrorNotice error={error} className="sm:col-span-2" />
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button disabled={pending || !form.cinemaId} className="btn btn-primary">
            {pending ? "A gravar…" : "Gravar"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
