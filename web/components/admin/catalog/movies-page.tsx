"use client";

import { useRef, useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { ApiError } from "@/lib/client-api";
import { date, duration } from "@/lib/format";
import { Badge, ConfirmDialog, Dialog, ErrorNotice, Field, Notice, type Page, PageHeader, Pager, toDayInput, useAction, useAdminData } from "./kit";

export interface AdminMovie {
  id: string;
  title: string;
  slug: string;
  synopsis: string;
  durationMin: number;
  ageRating: number;
  genres: string[];
  cast: string[];
  language: string;
  posterUrl: string;
  backdropUrl: string | null;
  trailerUrl: string | null;
  rating: number | null;
  releaseDate: string;
  showUntil: string | null;
  featured: boolean;
  active: boolean;
  upcomingSessions?: number;
}

type MoviesResponse = Page<AdminMovie> & { featuredCount: number; maxFeatured: number };

const AGES = [0, 6, 12, 14, 16, 18];
const ageLabel = (a: number) => (a ? `M/${a}` : "Todos");

export function MoviesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"" | "active" | "inactive" | "featured">("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminMovie | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const params = new URLSearchParams({ page: String(page), pageSize: "24" });
  if (q.trim()) params.set("q", q.trim());
  if (filter === "active") params.set("active", "true");
  if (filter === "inactive") params.set("active", "false");
  if (filter === "featured") params.set("featured", "true");
  const { data, error, reload } = useAdminData<MoviesResponse>(`/admin/movies?${params}`);

  return (
    <>
      <PageHeader
        title="Filmes"
        description={isAdmin ? "Cria e edita os filmes, as datas de exibição e o destaque da página inicial." : "Só o administrador altera filmes. Podes consultá-los para marcar sessões."}
      >
        {isAdmin && (
          <button className="btn btn-primary" onClick={() => setEditing("new")}>
            Novo filme
          </button>
        )}
      </PageHeader>

      <div className="panel mb-4 flex flex-wrap items-end gap-3 p-3">
        <Field label="Pesquisar" className="min-w-48 flex-1">
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Título, endereço ou género"
            className="field text-sm"
          />
        </Field>
        <Field label="Mostrar" className="w-44">
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as typeof filter);
              setPage(1);
            }}
            className="field text-sm"
          >
            <option value="">Todos</option>
            <option value="active">Activos</option>
            <option value="inactive">Desactivados</option>
            <option value="featured">No destaque</option>
          </select>
        </Field>
        {data && (
          <p className="pb-2 text-sm text-muted">
            Destaque: <strong className="text-slate-100">{data.featuredCount}</strong> de {data.maxFeatured}
          </p>
        )}
      </div>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading className="h-64" />}
      {data && !data.items.length && <p className="text-muted">Nenhum filme encontrado.</p>}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data?.items.map((m) => (
          <li key={m.id} className="panel flex gap-3 p-3">
            <Poster url={m.posterUrl} title={m.title} className="h-28 w-20" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{m.title}</p>
              <p className="text-xs text-muted">
                {duration(m.durationMin)} · {ageLabel(m.ageRating)} · {m.genres.join(", ") || "sem género"}
              </p>
              <p className="mt-1 text-xs text-muted">
                Estreia {date(m.releaseDate)}
                {m.showUntil && ` · até ${date(m.showUntil)}`}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {!m.active && <Badge tone="danger">Desactivado</Badge>}
                {m.featured && <Badge tone="zap">Destaque</Badge>}
                {new Date(m.releaseDate) > new Date() && <Badge tone="warn">Brevemente</Badge>}
                <Badge>{m.upcomingSessions ?? 0} sessões futuras</Badge>
              </div>
              <button className="btn mt-2 min-h-9 px-3" onClick={() => setEditing(m)}>
                {isAdmin ? "Editar" : "Ver ficha"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {data && <Pager page={data.page} total={data.total} pageSize={data.pageSize} onPage={setPage} />}

      {editing && (
        <MovieForm
          movie={editing === "new" ? null : editing}
          readOnly={!isAdmin}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            setNotice(msg);
            reload();
          }}
        />
      )}
    </>
  );
}

/** Pré-visualização do cartaz: imagem enviada (/uploads/…) ou endereço externo. */
function Poster({ url, title, className }: { url: string; title: string; className: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) {
    return <div className={`${className} grid shrink-0 place-items-center rounded-lg bg-white/5 text-center text-[10px] text-muted`}>sem imagem</div>;
  }
  // eslint-disable-next-line @next/next/no-img-element -- endereço externo qualquer, escolhido no backoffice
  return <img src={url} alt={`Cartaz de ${title}`} onError={() => setFailed(url)} className={`${className} shrink-0 rounded-lg bg-white/5 object-cover`} />;
}

const MAX_IMAGE_MB = 5;

/** Endereço da imagem, com botão para enviar um ficheiro (POST /admin/uploads/images). */
function ImageField({
  label,
  hint,
  className,
  value,
  required,
  onChange,
}: {
  label: string;
  hint: string;
  className?: string;
  value: string;
  required?: boolean;
  onChange: (url: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { run, pending, error, setError } = useAction();

  async function upload(file: File) {
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      setError(new ApiError("FILE_TOO_LARGE", `A imagem tem mais de ${MAX_IMAGE_MB} MB.`));
      return;
    }
    const body = new FormData();
    body.append("file", file);
    const res = await run<{ url: string }>("/admin/uploads/images", { method: "POST", body });
    if (res) onChange(res.url);
  }

  return (
    <div className={className}>
      <Field label={label} hint={hint}>
        <div className="flex gap-2">
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            required={required}
            maxLength={500}
            className="field min-w-0 flex-1"
            placeholder="https://… ou envia um ficheiro"
          />
          <button type="button" className="btn shrink-0 px-3" disabled={pending} onClick={() => fileInput.current?.click()}>
            {pending ? "A enviar…" : "Enviar imagem"}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // permite voltar a escolher o mesmo ficheiro
              if (file) void upload(file);
            }}
          />
        </div>
      </Field>
      <ErrorNotice error={error} className="mt-2" />
    </div>
  );
}

const list = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function MovieForm({ movie, readOnly, onClose, onSaved }: { movie: AdminMovie | null; readOnly: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const [form, setForm] = useState({
    title: movie?.title ?? "",
    slug: movie?.slug ?? "",
    synopsis: movie?.synopsis ?? "",
    durationMin: String(movie?.durationMin ?? ""),
    ageRating: String(movie?.ageRating ?? 12),
    genres: movie?.genres.join(", ") ?? "",
    cast: movie?.cast.join(", ") ?? "",
    language: movie?.language ?? "Português",
    posterUrl: movie?.posterUrl ?? "",
    backdropUrl: movie?.backdropUrl ?? "",
    trailerUrl: movie?.trailerUrl ?? "",
    rating: movie?.rating != null ? String(movie.rating) : "",
    releaseDate: movie ? toDayInput(movie.releaseDate) : "",
    showUntil: movie?.showUntil ? toDayInput(movie.showUntil) : "",
    featured: movie?.featured ?? false,
    active: movie?.active ?? true,
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const { run, pending, error } = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useAction();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      title: form.title,
      ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
      synopsis: form.synopsis,
      durationMin: Number(form.durationMin),
      ageRating: Number(form.ageRating),
      genres: list(form.genres),
      cast: list(form.cast),
      language: form.language,
      posterUrl: form.posterUrl.trim(),
      backdropUrl: form.backdropUrl.trim() || null,
      trailerUrl: form.trailerUrl.trim() || null,
      rating: form.rating ? Number(form.rating.replace(",", ".")) : null,
      releaseDate: form.releaseDate,
      showUntil: form.showUntil || null,
      featured: form.featured,
      active: form.active,
    };
    const saved = await run<AdminMovie>(movie ? `/admin/movies/${movie.id}` : "/admin/movies", { method: movie ? "PATCH" : "POST", body });
    if (saved) onSaved(movie ? `"${saved.title}" foi actualizado.` : `"${saved.title}" foi criado.`);
  }

  return (
    <Dialog open title={readOnly ? (movie?.title ?? "Filme") : movie ? `Editar: ${movie.title}` : "Novo filme"} onClose={onClose} wide>
      <form onSubmit={submit}>
        <fieldset disabled={readOnly} className="grid gap-4 md:grid-cols-[1fr_180px]">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Título" className="sm:col-span-2">
              <input value={form.title} onChange={set("title")} required maxLength={150} className="field" />
            </Field>
            <Field label="Endereço (slug)" hint="Vazio = gerado a partir do título. Aparece em /filmes/…">
              <input value={form.slug} onChange={set("slug")} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} className="field" placeholder="ngola-a-lenda" />
            </Field>
            <Field label="Idioma">
              <input value={form.language} onChange={set("language")} required maxLength={60} className="field" placeholder="Português, legendado" />
            </Field>
            <Field label="Sinopse" className="sm:col-span-2">
              <textarea value={form.synopsis} onChange={set("synopsis")} rows={4} maxLength={4000} className="field py-2" />
            </Field>
            <Field label="Duração (minutos)">
              <input type="number" min={1} max={600} value={form.durationMin} onChange={set("durationMin")} required className="field" />
            </Field>
            <Field label="Classificação etária">
              <select value={form.ageRating} onChange={set("ageRating")} className="field">
                {AGES.map((a) => (
                  <option key={a} value={a}>
                    {ageLabel(a)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Géneros" hint="Separados por vírgulas">
              <input value={form.genres} onChange={set("genres")} className="field" placeholder="Acção, Drama" />
            </Field>
            <Field label="Avaliação (0 a 5)">
              <input type="number" min={0} max={5} step={0.1} value={form.rating} onChange={set("rating")} className="field" />
            </Field>
            <Field label="Elenco" hint="Separado por vírgulas" className="sm:col-span-2">
              <input value={form.cast} onChange={set("cast")} className="field" />
            </Field>
            <Field label="Estreia">
              <input type="date" value={form.releaseDate} onChange={set("releaseDate")} required className="field" />
            </Field>
            <Field label="Fim de exibição (previsto)">
              <input type="date" value={form.showUntil} onChange={set("showUntil")} min={form.releaseDate || undefined} className="field" />
            </Field>
            <ImageField
              label="Cartaz"
              hint="Envia uma imagem (JPG, PNG ou WebP, até 5 MB, de preferência vertical 2:3) ou cola um endereço."
              className="sm:col-span-2"
              value={form.posterUrl}
              required
              onChange={(posterUrl) => setForm((f) => ({ ...f, posterUrl }))}
            />
            <ImageField
              label="Imagem de fundo (opcional)"
              hint="Horizontal 16:9. Sem ela, usa-se o cartaz."
              className="sm:col-span-2"
              value={form.backdropUrl}
              onChange={(backdropUrl) => setForm((f) => ({ ...f, backdropUrl }))}
            />
            <Field label="Trailer (YouTube ou outro, opcional)" className="sm:col-span-2">
              <input type="url" value={form.trailerUrl} onChange={set("trailerUrl")} maxLength={500} className="field" placeholder="https://" />
            </Field>
            <div className="flex flex-wrap gap-6 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.featured} onChange={set("featured")} className="size-5 accent-zap" />
                No destaque da página inicial (máx. 5)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.active} onChange={set("active")} className="size-5 accent-zap" />
                Activo (desactivado não aparece no site)
              </label>
            </div>
          </div>
          <div className="space-y-3">
            <p className="text-sm text-muted">Pré-visualização</p>
            <Poster url={form.posterUrl} title={form.title || "filme"} className="aspect-[2/3] w-full" />
            {form.backdropUrl && <Poster url={form.backdropUrl} title={`${form.title} (fundo)`} className="aspect-video w-full" />}
          </div>
        </fieldset>
        <ErrorNotice error={error} className="mt-4" />
        <div className="mt-6 flex flex-wrap justify-between gap-2">
          {movie && !readOnly ? (
            <button type="button" className="btn border-danger/60 text-red-300" onClick={() => setConfirmDelete(true)}>
              Apagar
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn">
              {readOnly ? "Fechar" : "Cancelar"}
            </button>
            {!readOnly && (
              <button disabled={pending} className="btn btn-primary">
                {pending ? "A gravar…" : "Gravar"}
              </button>
            )}
          </div>
        </div>
      </form>
      {confirmDelete && movie && (
        <ConfirmDialog
          open
          title="Apagar filme?"
          message={<p>Só é possível apagar filmes sem sessões. Se já teve sessões, desactiva-o: deixa de aparecer no site e o histórico fica.</p>}
          confirmLabel="Apagar"
          pending={del.pending}
          error={del.error}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            // DELETE responde 204 (undefined); null = erro, já mostrado na caixa.
            if ((await del.run(`/admin/movies/${movie.id}`, { method: "DELETE" })) !== null) onSaved(`"${movie.title}" foi apagado.`);
          }}
        />
      )}
    </Dialog>
  );
}
