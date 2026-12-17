"use client";

import Link from "next/link";
import { useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import type { Format } from "@/lib/types";
import { type AdminCinema, Badge, ChipToggle, Dialog, ErrorNotice, Field, FORMAT_LABEL, FORMATS, Notice, PageHeader, useAction, useCinemas } from "./kit";

export function CinemasPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const { data, error, reload } = useCinemas();
  const [cinemaForm, setCinemaForm] = useState<AdminCinema | "new" | null>(null);
  const [roomFor, setRoomFor] = useState<AdminCinema | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <PageHeader title="Cinemas e salas" description="Formatos de cada sala, regra do lugar isolado (RN-14) e mapa de lugares.">
        {isAdmin && (
          <button className="btn btn-primary" onClick={() => setCinemaForm("new")}>
            Novo cinema
          </button>
        )}
      </PageHeader>
      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading className="h-64" />}

      <div className="space-y-4">
        {data?.map((c) => (
          <section key={c.id} className="panel p-4" aria-labelledby={`cinema-${c.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id={`cinema-${c.id}`} className="text-lg">
                  {c.name} {!c.active && <Badge tone="danger">Inactivo</Badge>}
                </h2>
                <p className="text-sm text-muted">
                  {c.address}, {c.city}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {isAdmin && (
                  <button className="btn min-h-9 px-3" onClick={() => setCinemaForm(c)}>
                    Editar cinema
                  </button>
                )}
                <button className="btn min-h-9 px-3" onClick={() => setRoomFor(c)}>
                  Nova sala
                </button>
              </div>
            </div>
            {c.rooms.length ? (
              <ul className="mt-3 divide-y divide-line">
                {c.rooms.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                    <span className="min-w-28 font-semibold">{r.name}</span>
                    <span className="flex gap-1">
                      {r.formats.map((f) => (
                        <Badge key={f} tone={f === "VIP" ? "vip" : "zap"}>
                          {FORMAT_LABEL[f]}
                        </Badge>
                      ))}
                    </span>
                    <span className="text-sm text-muted">{r.capacity} lugares</span>
                    {!r.noSingleGap && <Badge tone="warn">Lugar isolado permitido</Badge>}
                    <Link href={`/admin/cinemas/salas/${r.id}`} className="btn ml-auto min-h-9 px-3">
                      Editar sala e mapa
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted">Ainda sem salas.</p>
            )}
          </section>
        ))}
      </div>

      {cinemaForm && (
        <CinemaForm
          cinema={cinemaForm === "new" ? null : cinemaForm}
          onClose={() => setCinemaForm(null)}
          onSaved={(msg) => {
            setCinemaForm(null);
            setNotice(msg);
            reload();
          }}
        />
      )}
      {roomFor && (
        <NewRoom
          cinema={roomFor}
          onClose={() => setRoomFor(null)}
          onSaved={(msg) => {
            setRoomFor(null);
            setNotice(msg);
            reload();
          }}
        />
      )}
    </>
  );
}

function CinemaForm({ cinema, onClose, onSaved }: { cinema: AdminCinema | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const [form, setForm] = useState({
    name: cinema?.name ?? "",
    address: cinema?.address ?? "",
    city: cinema?.city ?? "Luanda",
    lat: cinema?.lat != null ? String(cinema.lat) : "",
    lng: cinema?.lng != null ? String(cinema.lng) : "",
    active: cinema?.active ?? true,
  });
  const { run, pending, error } = useAction();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      name: form.name,
      address: form.address,
      city: form.city,
      lat: form.lat ? Number(form.lat) : null,
      lng: form.lng ? Number(form.lng) : null,
      active: form.active,
    };
    const saved = await run<AdminCinema>(cinema ? `/admin/cinemas/${cinema.id}` : "/admin/cinemas", { method: cinema ? "PATCH" : "POST", body });
    if (saved) onSaved(`${saved.name} foi gravado.`);
  }

  return (
    <Dialog open title={cinema ? `Editar ${cinema.name}` : "Novo cinema"} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome" className="sm:col-span-2">
          <input value={form.name} onChange={set("name")} required minLength={2} maxLength={120} className="field" />
        </Field>
        <Field label="Morada" className="sm:col-span-2">
          <input value={form.address} onChange={set("address")} required minLength={2} maxLength={250} className="field" />
        </Field>
        <Field label="Cidade">
          <input value={form.city} onChange={set("city")} required className="field" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Latitude">
            <input type="number" step="any" value={form.lat} onChange={set("lat")} className="field" />
          </Field>
          <Field label="Longitude">
            <input type="number" step="any" value={form.lng} onChange={set("lng")} className="field" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={form.active} onChange={set("active")} className="size-5 accent-zap" />
          Activo (um cinema inactivo e as suas sessões deixam de aparecer no site)
        </label>
        <ErrorNotice error={error} className="sm:col-span-2" />
        <div className="flex justify-end gap-2 sm:col-span-2">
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

function NewRoom({ cinema, onClose, onSaved }: { cinema: AdminCinema; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState(`Sala ${cinema.rooms.length + 1}`);
  const [formats, setFormats] = useState<Format[]>(["F2D"]);
  const [grid, setGrid] = useState({ rows: "8", perRow: "14", aisles: "4, 10" });
  const [noSingleGap, setNoSingleGap] = useState(true);
  const { run, pending, error } = useAction();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const aisleAfter = grid.aisles
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const room = await run<{ id: string; name: string }>("/admin/rooms", {
      body: { cinemaId: cinema.id, name, formats, noSingleGap, grid: { rows: Number(grid.rows), perRow: Number(grid.perRow), aisleAfter } },
    });
    if (room) onSaved(`${room.name} foi criada. Abre "Editar sala e mapa" para marcar VIP, mobilidade reduzida e corredores.`);
  }

  return (
    <Dialog open title={`Nova sala em ${cinema.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome">
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} className="field" />
        </Field>
        <ChipToggle label="Formatos suportados (RN-01)" options={FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))} value={formats} onChange={setFormats} />
        <div className="grid grid-cols-3 gap-2">
          <Field label="Filas">
            <input type="number" min={1} max={26} value={grid.rows} onChange={(e) => setGrid({ ...grid, rows: e.target.value })} required className="field" />
          </Field>
          <Field label="Lugares por fila">
            <input type="number" min={1} max={40} value={grid.perRow} onChange={(e) => setGrid({ ...grid, perRow: e.target.value })} required className="field" />
          </Field>
          <Field label="Corredor depois do lugar">
            <input value={grid.aisles} onChange={(e) => setGrid({ ...grid, aisles: e.target.value })} className="field" placeholder="4, 10" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={noSingleGap} onChange={(e) => setNoSingleGap(e.target.checked)} className="size-5 accent-zap" />
          Não deixar um lugar livre isolado entre dois ocupados (RN-14)
        </label>
        <ErrorNotice error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button disabled={pending || !formats.length} className="btn btn-primary">
            {pending ? "A criar…" : "Criar sala"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
