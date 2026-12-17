"use client";

import { useMemo, useState } from "react";
import { Loading } from "@/components/badges";
import { ApiError } from "@/lib/client-api";
import { date, time } from "@/lib/format";
import type { Format } from "@/lib/types";
import {
  type AdminCinema,
  Badge,
  ChipToggle,
  CinemaSelect,
  ConfirmDialog,
  Dialog,
  ErrorNotice,
  Field,
  FORMAT_LABEL,
  fromLocalInput,
  Notice,
  type Page,
  PageHeader,
  Pager,
  toDayInput,
  toLocalInput,
  dayFromNow,
  useAction,
  useAdminData,
  useCinemas,
  WEEKDAYS_SHORT,
} from "./kit";
import type { AdminMovie } from "./movies-page";

type Status = "DRAFT" | "PUBLISHED" | "SOLD_OUT" | "FINISHED" | "CANCELLED";

interface AdminSession {
  id: string;
  startsAt: string;
  endsAt: string;
  format: Format;
  status: Status;
  seriesId: string | null;
  cancelReason: string | null;
  movie: { id: string; title: string; durationMin: number };
  room: { id: string; name: string };
  cinema: { id: string; name: string };
  capacity: number;
  sold: number;
  activeOrders: number;
}

interface Conflict {
  startsAt: string;
  endsAt: string;
  with: { id: string | null; movie: string; startsAt: string; endsAt: string; status: string };
}

interface BulkResult {
  total: number;
  past: number;
  creatable: number;
  created: number;
  conflicts: Conflict[];
  sessions: { startsAt: string; endsAt: string; conflict: boolean }[];
}

const STATUS: Record<Status, { label: string; tone: "line" | "zap" | "ok" | "warn" | "danger" }> = {
  DRAFT: { label: "Rascunho", tone: "warn" },
  PUBLISHED: { label: "Publicada", tone: "ok" },
  SOLD_OUT: { label: "Esgotada", tone: "zap" },
  FINISHED: { label: "Terminada", tone: "line" },
  CANCELLED: { label: "Cancelada", tone: "danger" },
};

export function SessionsPage() {
  const cinemas = useCinemas();
  const movies = useAdminData<Page<AdminMovie>>("/admin/movies?pageSize=200&active=true");
  const [filters, setFilters] = useState({ cinemaId: "", roomId: "", movieId: "", status: "", from: dayFromNow(0), to: "" });
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminSession | null>(null);
  const [cancelling, setCancelling] = useState<AdminSession | null>(null);
  const [deleting, setDeleting] = useState<AdminSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  const params = new URLSearchParams({ page: String(page), pageSize: "100" });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const { data, error, reload } = useAdminData<Page<AdminSession>>(`/admin/sessions?${params}`);
  const rooms = (cinemas.data ?? []).filter((c) => !filters.cinemaId || c.id === filters.cinemaId).flatMap((c) => c.rooms.map((r) => ({ ...r, cinema: c.name })));
  const setFilter = (k: keyof typeof filters) => (v: string) => {
    setFilters((f) => ({ ...f, [k]: v, ...(k === "cinemaId" ? { roomId: "" } : {}) }));
    setPage(1);
  };

  const days = useMemo(() => {
    const groups = new Map<string, AdminSession[]>();
    for (const s of data?.items ?? []) {
      const d = toDayInput(s.startsAt);
      groups.set(d, [...(groups.get(d) ?? []), s]);
    }
    return [...groups.entries()];
  }, [data]);
  const drafts = (data?.items ?? []).filter((s) => s.status === "DRAFT" && new Date(s.startsAt) > new Date());

  const done = (msg: string) => {
    setNotice(msg);
    reload();
  };

  async function publish(list: AdminSession[]) {
    let ok = 0;
    for (const s of list) if (await action.run(`/admin/sessions/${s.id}`, { method: "PATCH", body: { status: "PUBLISHED" } })) ok++;
    done(ok === 1 ? "Sessão publicada: já está à venda no site." : `${ok} sessões publicadas.`);
  }

  return (
    <>
      <PageHeader title="Sessões" description="Sessões individuais ou em série. Uma sessão em rascunho não aparece no site até ser publicada (RN-05).">
        {drafts.length > 1 && (
          <button className="btn" disabled={action.pending} onClick={() => publish(drafts)}>
            Publicar {drafts.length} rascunhos
          </button>
        )}
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          Nova sessão
        </button>
      </PageHeader>

      <div className="panel mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <CinemaSelect cinemas={cinemas.data} value={filters.cinemaId} onChange={setFilter("cinemaId")} allowAll={(cinemas.data?.length ?? 0) > 1} />
        <Field label="Sala">
          <select value={filters.roomId} onChange={(e) => setFilter("roomId")(e.target.value)} className="field text-sm">
            <option value="">Todas</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {filters.cinemaId || (cinemas.data?.length ?? 0) <= 1 ? "" : ` · ${r.cinema}`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Filme">
          <select value={filters.movieId} onChange={(e) => setFilter("movieId")(e.target.value)} className="field text-sm">
            <option value="">Todos</option>
            {movies.data?.items.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Estado">
          <select value={filters.status} onChange={(e) => setFilter("status")(e.target.value)} className="field text-sm">
            <option value="">Todos</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="De">
          <input type="date" value={filters.from} onChange={(e) => setFilter("from")(e.target.value)} className="field text-sm" />
        </Field>
        <Field label="Até">
          <input type="date" value={filters.to} min={filters.from} onChange={(e) => setFilter("to")(e.target.value)} className="field text-sm" />
        </Field>
      </div>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      <ErrorNotice error={action.error} className="mb-4" />
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading className="h-64" />}
      {data && !data.items.length && <p className="text-muted">Não há sessões com estes filtros.</p>}

      <div className="space-y-5">
        {days.map(([day, list]) => (
          <section key={day} aria-label={date(list[0].startsAt)}>
            <h2 className="mb-2 text-sm font-semibold text-muted capitalize">{date(list[0].startsAt)}</h2>
            <ul className="panel divide-y divide-line">
              {list.map((s) => {
                const open = s.status !== "CANCELLED" && s.status !== "FINISHED" && new Date(s.endsAt) > new Date();
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                    <span className="w-24 font-semibold tabular-nums">
                      {time(s.startsAt)}
                      <span className="block text-xs font-normal text-muted">até {time(new Date(new Date(s.startsAt).getTime() + s.movie.durationMin * 60_000).toISOString())}</span>
                    </span>
                    <span className="min-w-40 flex-1">
                      <span className="font-semibold">{s.movie.title}</span>
                      <span className="block text-xs text-muted">
                        {s.room.name}
                        {(cinemas.data?.length ?? 0) > 1 && ` · ${s.cinema.name}`}
                        {s.seriesId && " · série"}
                      </span>
                    </span>
                    <Badge tone={s.format === "VIP" ? "vip" : "zap"}>{FORMAT_LABEL[s.format]}</Badge>
                    <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                    <span className="w-24 text-sm text-muted tabular-nums">
                      {s.sold}/{s.capacity} vendidos
                    </span>
                    <span className="ml-auto flex flex-wrap gap-1.5">
                      {s.status === "DRAFT" && open && (
                        <button className="btn min-h-9 px-3" disabled={action.pending} onClick={() => publish([s])}>
                          Publicar
                        </button>
                      )}
                      {open && s.activeOrders === 0 && s.sold === 0 && (
                        <button className="btn min-h-9 px-3" onClick={() => setEditing(s)}>
                          Editar
                        </button>
                      )}
                      {s.status === "DRAFT" && s.activeOrders === 0 && (
                        <button className="btn min-h-9 px-3" onClick={() => setDeleting(s)}>
                          Apagar
                        </button>
                      )}
                      {open && s.status !== "DRAFT" && (
                        <button className="btn min-h-9 border-danger/60 px-3 text-red-300" onClick={() => setCancelling(s)}>
                          Cancelar
                        </button>
                      )}
                    </span>
                    {s.status === "CANCELLED" && s.cancelReason && <p className="w-full text-xs text-muted">Motivo: {s.cancelReason}</p>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {data && <Pager page={data.page} total={data.total} pageSize={data.pageSize} onPage={setPage} />}

      {creating && (
        <SessionForm
          cinemas={cinemas.data ?? []}
          movies={movies.data?.items ?? []}
          onClose={() => setCreating(false)}
          onSaved={(msg) => {
            setCreating(false);
            done(msg);
          }}
        />
      )}
      {editing && (
        <SessionForm
          session={editing}
          cinemas={cinemas.data ?? []}
          movies={movies.data?.items ?? []}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            done(msg);
          }}
        />
      )}
      {cancelling && (
        <ConfirmDialog
          open
          reason
          title="Cancelar sessão?"
          message={
            <>
              <p>
                <strong>{cancelling.movie.title}</strong>, {date(cancelling.startsAt)} às {time(cancelling.startsAt)} ({cancelling.room.name}).
              </p>
              <p className="mt-2">
                {cancelling.activeOrders
                  ? `Os ${cancelling.activeOrders} pedidos desta sessão vão ser cancelados. Os pagos são reembolsados na totalidade (bilhetes, snacks e taxa) pelo mesmo método, e os clientes recebem email e SMS (RN-45).`
                  : "Esta sessão ainda não tem pedidos."}
              </p>
              <p className="mt-2 text-warn">Esta acção não se pode desfazer.</p>
            </>
          }
          confirmLabel="Cancelar sessão"
          pending={action.pending}
          error={action.error}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            const r = await action.run<{ refunded: number; cancelled: number; failed: { code: string; message: string }[] }>(`/admin/sessions/${cancelling.id}/cancel`, { body: { reason } });
            if (r) {
              setCancelling(null);
              done(
                `Sessão cancelada. ${r.refunded} pedidos reembolsados, ${r.cancelled} por pagar cancelados.` +
                  (r.failed.length ? ` Falharam ${r.failed.length} (${r.failed.map((f) => f.code).join(", ")}): trata-os em Vendas e bilhetes.` : ""),
              );
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="Apagar rascunho?"
          message={
            <p>
              {deleting.movie.title}, {date(deleting.startsAt)} às {time(deleting.startsAt)}.
            </p>
          }
          confirmLabel="Apagar"
          pending={action.pending}
          error={action.error}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            if ((await action.run(`/admin/sessions/${deleting.id}`, { method: "DELETE" })) !== null) {
              setDeleting(null);
              done("Rascunho apagado.");
            }
          }}
        />
      )}
    </>
  );
}

function SessionForm({
  session,
  cinemas,
  movies,
  onClose,
  onSaved,
}: {
  session?: AdminSession;
  cinemas: AdminCinema[];
  movies: AdminMovie[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const rooms = cinemas.flatMap((c) => c.rooms.map((r) => ({ ...r, cinema: c.name })));
  const [mode, setMode] = useState<"single" | "series">("single");
  const [form, setForm] = useState({
    movieId: session?.movie.id ?? movies[0]?.id ?? "",
    roomId: session?.room.id ?? rooms[0]?.id ?? "",
    format: (session?.format ?? "F2D") as Format,
    startsAt: session ? toLocalInput(session.startsAt) : `${dayFromNow(1)}T19:00`,
    from: dayFromNow(1),
    to: dayFromNow(14),
    times: ["19:00"],
    weekdays: [] as string[],
    publish: false,
  });
  const [newTime, setNewTime] = useState("21:30");
  const [preview, setPreview] = useState<BulkResult | null>(null);
  const { run, pending, error, setError } = useAction();
  const room = rooms.find((r) => r.id === form.roomId);
  const movie = movies.find((m) => m.id === form.movieId);
  const formatOk = !room || room.formats.includes(form.format);
  const conflicts: Conflict[] = preview?.conflicts ?? (error instanceof ApiError && Array.isArray(error.details?.conflicts) ? (error.details.conflicts as Conflict[]) : []);

  const update = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => {
      const next = { ...f, [k]: v };
      // RN-01: ao mudar de sala, escolhe um formato que ela suporta.
      if (k === "roomId") {
        const r = rooms.find((x) => x.id === v);
        if (r && !r.formats.includes(next.format)) next.format = r.formats[0];
      }
      return next;
    });
    setPreview(null);
    setError(null);
  };

  const seriesBody = (extra: object) => ({
    movieId: form.movieId,
    roomId: form.roomId,
    format: form.format,
    from: form.from,
    to: form.to,
    times: form.times,
    weekdays: form.weekdays.map(Number),
    status: form.publish ? "PUBLISHED" : "DRAFT",
    ...extra,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (session) {
      const r = await run(`/admin/sessions/${session.id}`, {
        method: "PATCH",
        body: { movieId: form.movieId, roomId: form.roomId, format: form.format, startsAt: fromLocalInput(form.startsAt) },
      });
      if (r) onSaved("Sessão alterada.");
      return;
    }
    if (mode === "single") {
      const r = await run(`/admin/sessions`, {
        body: { movieId: form.movieId, roomId: form.roomId, format: form.format, startsAt: fromLocalInput(form.startsAt), status: form.publish ? "PUBLISHED" : "DRAFT" },
      });
      if (r) onSaved(form.publish ? "Sessão criada e publicada." : "Sessão criada em rascunho. Publica-a para abrir a venda.");
      return;
    }
    const r = await run<BulkResult>(`/admin/sessions/bulk`, { body: seriesBody({}) });
    if (r) onSaved(`${r.created} sessões criadas${form.publish ? " e publicadas" : " em rascunho"}.`);
  }

  async function check() {
    const r = await run<BulkResult>(`/admin/sessions/bulk`, { body: seriesBody({ dryRun: true }) });
    if (r) setPreview(r);
  }

  async function createFree() {
    const r = await run<BulkResult>(`/admin/sessions/bulk`, { body: seriesBody({ skipConflicts: true }) });
    if (r) onSaved(`${r.created} sessões criadas; ${r.conflicts.length} saltadas por conflito.`);
  }

  const creatable = preview?.creatable ?? (conflicts.length && mode === "series" ? null : undefined);

  return (
    <Dialog open title={session ? "Editar sessão" : "Nova sessão"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        {!session && (
          <div role="radiogroup" aria-label="Tipo" className="flex gap-2">
            {(["single", "series"] as const).map((m) => (
              <label key={m} className="cursor-pointer">
                <input type="radio" name="mode" className="peer sr-only" checked={mode === m} onChange={() => (setMode(m), setPreview(null), setError(null))} />
                <span className="chip peer-checked:border-zap peer-checked:bg-zap/15 peer-checked:text-zap peer-focus-visible:outline-2 peer-focus-visible:outline-zap">
                  {m === "single" ? "Uma sessão" : "Em série"}
                </span>
              </label>
            ))}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Filme">
            <select value={form.movieId} onChange={(e) => update("movieId", e.target.value)} required className="field">
              {movies.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.durationMin} min)
                </option>
              ))}
            </select>
          </Field>
          <Field label="Sala">
            <select value={form.roomId} onChange={(e) => update("roomId", e.target.value)} required className="field">
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {cinemas.length > 1 ? ` · ${r.cinema}` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Formato" hint={room ? `Esta sala: ${room.formats.map((f) => FORMAT_LABEL[f]).join(", ")}` : undefined}>
            <select value={form.format} onChange={(e) => update("format", e.target.value as Format)} className="field">
              {(["F2D", "F3D", "VIP"] as Format[]).map((f) => (
                <option key={f} value={f} disabled={!!room && !room.formats.includes(f)}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {(session || mode === "single") && (
          <Field label="Início (hora de Luanda)" hint={movie ? `Ocupa a sala ${movie.durationMin} min + 20 min de limpeza (RN-02).` : undefined}>
            <input type="datetime-local" value={form.startsAt} onChange={(e) => update("startsAt", e.target.value)} required className="field sm:max-w-xs" />
          </Field>
        )}

        {!session && mode === "series" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Primeiro dia">
              <input type="date" value={form.from} min={dayFromNow(0)} onChange={(e) => update("from", e.target.value)} required className="field" />
            </Field>
            <Field label="Último dia">
              <input type="date" value={form.to} min={form.from} onChange={(e) => update("to", e.target.value)} required className="field" />
            </Field>
            <div>
              <p className="text-sm text-muted">Horas</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {form.times.map((t) => (
                  <span key={t} className="chip gap-2">
                    {t}
                    <button type="button" aria-label={`Tirar ${t}`} className="text-muted hover:text-red-300" onClick={() => update("times", form.times.filter((x) => x !== t))}>
                      ✕
                    </button>
                  </span>
                ))}
                <input type="time" aria-label="Nova hora" value={newTime} onChange={(e) => setNewTime(e.target.value)} className="field min-h-9 w-28 text-sm" />
                <button
                  type="button"
                  className="btn min-h-9 px-3"
                  disabled={!newTime || form.times.includes(newTime)}
                  onClick={() => update("times", [...form.times, newTime].sort())}
                >
                  Juntar hora
                </button>
              </div>
            </div>
            <ChipToggle
              label="Dias da semana (nenhum = todos)"
              options={WEEKDAYS_SHORT.map((d, i) => ({ value: String(i), label: d }))}
              value={form.weekdays}
              onChange={(v) => update("weekdays", v)}
            />
          </div>
        )}

        {!session && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.publish} onChange={(e) => update("publish", e.target.checked)} className="size-5 accent-zap" />
            Publicar já (abre a venda no site). Sem isto, fica em rascunho.
          </label>
        )}

        {!formatOk && <Notice tone="error">A sala escolhida não suporta {FORMAT_LABEL[form.format]} (RN-01).</Notice>}
        {preview && (
          <Notice tone={preview.conflicts.length ? "warn" : "ok"}>
            {preview.total} sessões na série{preview.past ? ` (${preview.past} já passaram e foram ignoradas)` : ""}: {preview.creatable} sem conflitos
            {preview.conflicts.length ? `, ${preview.conflicts.length} chocam com outras sessões.` : "."}
          </Notice>
        )}
        {error !== null && !(error instanceof ApiError && error.code === "SESSION_CONFLICT" && mode === "series") && <ErrorNotice error={error} />}
        {conflicts.length > 0 && (
          <div className="rounded-xl border border-warn/40 p-3">
            <p className="text-sm font-semibold text-warn">
              {conflicts.length === 1 ? "1 conflito" : `${conflicts.length} conflitos`} na sala (RN-02: duração do filme + 20 min de limpeza)
            </p>
            <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto text-sm">
              {conflicts.map((c, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold capitalize">
                    {date(c.startsAt)} {time(c.startsAt)}
                  </span>
                  <span className="text-muted">
                    choca com «{c.with.movie}» {time(c.with.startsAt)}–{time(c.with.endsAt)}
                    {c.with.status === "NEW" ? " (da própria série)" : c.with.status === "DRAFT" ? " (rascunho)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          {!session && mode === "series" && (
            <button type="button" className="btn" disabled={pending || !form.times.length} onClick={check}>
              Ver sessões e conflitos
            </button>
          )}
          {!session && mode === "series" && conflicts.length > 0 ? (
            <button type="button" className="btn btn-primary" disabled={pending || creatable === 0} onClick={createFree}>
              Criar só as que não chocam{creatable != null ? ` (${creatable})` : ""}
            </button>
          ) : (
            <button disabled={pending || !formatOk || (mode === "series" && !form.times.length)} className="btn btn-primary">
              {pending ? "Aguarda…" : session ? "Gravar" : mode === "single" ? "Criar sessão" : "Criar série"}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
