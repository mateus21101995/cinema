"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Loading } from "@/components/badges";
import type { Format, SeatKind } from "@/lib/types";
import { ChipToggle, ConfirmDialog, ErrorNotice, Field, FORMAT_LABEL, FORMATS, Notice, PageHeader, useAction, useAdminData } from "./kit";
import { type EditorSeat, SeatEditor } from "./seat-editor";

interface RoomDetail {
  id: string;
  name: string;
  formats: Format[];
  noSingleGap: boolean;
  cinemaId: string;
  cinema: { id: string; name: string };
  seats: { id: string; row: string; number: number; x: number; y: number; kind: SeatKind; locked: boolean; hasHistory: boolean }[];
}

const toEditor = (room: RoomDetail): EditorSeat[] => room.seats.map((s) => ({ ...s, key: s.id }));

export function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error } = useAdminData<RoomDetail>(`/admin/rooms/${id}`);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Loading className="h-96" />;
  return <RoomEditor key={data.id} room={data} />;
}

function RoomEditor({ room: initial }: { room: RoomDetail }) {
  const router = useRouter();
  const [room, setRoom] = useState(initial);
  const [seats, setSeats] = useState(() => toEditor(initial));
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [settings, setSettings] = useState({ name: initial.name, formats: initial.formats, noSingleGap: initial.noSingleGap });
  const layout = useAction();
  const meta = useAction();
  const del = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(seats.map(plain)) !== JSON.stringify(toEditor(room).map(plain));
  const locked = room.seats.filter((s) => s.locked).length;

  // Avisa antes de sair com alterações ao mapa por gravar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function saveLayout() {
    setSaved(null);
    const result = await layout.run<RoomDetail>(`/admin/rooms/${room.id}/layout`, {
      method: "PUT",
      body: { seats: seats.map(({ id, row, number, x, y, kind }) => ({ ...(id ? { id } : {}), row, number, x, y, kind })) },
    });
    if (result) {
      setRoom(result);
      setSeats(toEditor(result));
      setSaved("Mapa gravado.");
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaved(null);
    const result = await meta.run<RoomDetail>(`/admin/rooms/${room.id}`, { method: "PATCH", body: settings });
    if (result) {
      setRoom((r) => ({ ...r, name: result.name, formats: result.formats, noSingleGap: result.noSingleGap }));
      setSaved("Dados da sala gravados.");
    }
  }

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/admin/cinemas" className="text-zap hover:underline">
          ← Cinemas e salas
        </Link>
      </p>
      <PageHeader title={`${room.name} · ${room.cinema.name}`} description="Desenha o mapa: clica ou arrasta para pintar lugares; uma coluna vazia é um corredor." />
      {saved && (
        <Notice tone="ok" className="mb-4">
          {saved}
        </Notice>
      )}

      <form onSubmit={saveSettings} className="panel mb-4 grid gap-4 p-4 md:grid-cols-[1fr_auto_auto] md:items-end">
        <Field label="Nome da sala">
          <input value={settings.name} onChange={(e) => setSettings({ ...settings, name: e.target.value })} required maxLength={60} className="field" />
        </Field>
        <ChipToggle
          label="Formatos (RN-01)"
          options={FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))}
          value={settings.formats}
          onChange={(formats) => setSettings({ ...settings, formats })}
        />
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex max-w-52 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.noSingleGap}
              onChange={(e) => setSettings({ ...settings, noSingleGap: e.target.checked })}
              className="size-5 shrink-0 accent-zap"
            />
            Impedir lugar livre isolado (RN-14)
          </label>
          <button disabled={meta.pending || !settings.formats.length} className="btn btn-primary">
            Gravar sala
          </button>
        </div>
        <ErrorNotice error={meta.error} className="md:col-span-3" />
      </form>

      <section className="panel p-4" aria-labelledby="mapa">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="mapa" className="text-lg">
            Mapa de lugares
          </h2>
          <div className="flex gap-2">
            <button type="button" className="btn min-h-9 px-3" disabled={!dirty} onClick={() => setSeats(toEditor(room))}>
              Desfazer alterações
            </button>
            <button type="button" className="btn btn-primary min-h-9 px-4" disabled={!dirty || layout.pending} onClick={saveLayout}>
              {layout.pending ? "A gravar…" : "Gravar mapa"}
            </button>
          </div>
        </div>
        {locked > 0 && (
          <Notice tone="warn" className="mb-3">
            {locked} lugares têm bilhetes vendidos para sessões futuras: não podem ser apagados nem alterados até essas sessões terminarem.
          </Notice>
        )}
        {message && (
          <Notice tone="warn" className="mb-3">
            {message}
          </Notice>
        )}
        <ErrorNotice error={layout.error} className="mb-3" />
        {dirty && <p className="mb-2 text-sm text-warn">Há alterações por gravar.</p>}
        <SeatEditor seats={seats} onChange={setSeats} onMessage={setMessage} />
      </section>

      <div className="mt-6">
        <button type="button" className="btn border-danger/60 text-red-300" onClick={() => setConfirmDelete(true)}>
          Apagar sala
        </button>
      </div>
      {confirmDelete && (
        <ConfirmDialog
          open
          title={`Apagar ${room.name}?`}
          message={<p>Só é possível apagar salas que nunca tiveram sessões. Esta acção não se pode desfazer.</p>}
          confirmLabel="Apagar sala"
          pending={del.pending}
          error={del.error}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            if ((await del.run(`/admin/rooms/${room.id}`, { method: "DELETE" })) !== null) router.push("/admin/cinemas");
          }}
        />
      )}
    </>
  );
}

const plain = ({ id, row, number, x, y, kind }: EditorSeat) => ({ id, row, number, x, y, kind });
