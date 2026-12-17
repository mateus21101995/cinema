"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { type Role, useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { ROLE_LABEL } from "../nav";
import { CinemaSelect, useCinemas } from "./filters";
import type { Page, StaffDetail, StaffUser } from "./types";
import { ACTION, Empty, ErrorNote, Field, Modal, OkNote, PageTitle, Pager, query, Table, Td, Th, Tag, useApiData, when } from "./ui";

const ROLES_ADMIN: Role[] = ["STAFF_DOOR", "STAFF_BAR", "BOX_OFFICE", "MANAGER", "ADMIN"];
const ROLES_MANAGER: Role[] = ["STAFF_DOOR", "STAFF_BAR", "BOX_OFFICE"];
/** Como cada perfil entra (cap. 1.3): PIN no /staff, palavra-passe no /admin. */
const NEEDS: Partial<Record<Role, string>> = {
  STAFF_DOOR: "Entra no painel de validação com email e PIN.",
  STAFF_BAR: "Entra no painel de validação com email e PIN.",
  BOX_OFFICE: "Entra no backoffice (bilheteira) com email e palavra-passe.",
  MANAGER: "Entra no backoffice com palavra-passe; o PIN é opcional (painel de validação).",
  ADMIN: "Acesso total ao backoffice, sem cinema.",
};

/** Funcionários: criar, editar, PIN, desactivar, desbloquear e registo de actividade. */
export function StaffPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState({ q: "", role: "", state: "active", cinemaId: "" });
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const list = useApiData<Page<StaffUser>>(`/admin/users${query({ ...filters, page })}`);
  const roles = user?.role === "ADMIN" ? ROLES_ADMIN : ROLES_MANAGER;
  const set = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };

  return (
    <div>
      <PageTitle title="Funcionários" lead={user?.role === "ADMIN" ? "Todos os cinemas." : "Porteiros, bar e bilheteira do teu cinema."}>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          Novo funcionário
        </button>
      </PageTitle>
      <form
        className="panel mb-4 flex flex-wrap items-end gap-3 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q: text.trim() });
        }}
      >
        <Field label="Nome ou email" className="min-w-48 flex-1">
          <input className="field min-h-10" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label="Perfil">
          <select className="field min-h-10 w-auto" value={filters.role} onChange={(e) => set({ role: e.target.value })}>
            <option value="">Todos</option>
            {ROLES_ADMIN.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Estado">
          <select className="field min-h-10 w-auto" value={filters.state} onChange={(e) => set({ state: e.target.value })}>
            <option value="">Todos</option>
            <option value="active">Activos</option>
            <option value="inactive">Desactivados</option>
          </select>
        </Field>
        <CinemaSelect value={filters.cinemaId} onChange={(cinemaId) => set({ cinemaId })} />
        <button className="btn min-h-10">Pesquisar</button>
      </form>
      <div className="mb-3">
        <OkNote>{ok}</OkNote>
        <ErrorNote>{list.error}</ErrorNote>
      </div>
      <section className="panel p-2">
        {!list.data ? (
          <Loading className="h-48" />
        ) : list.data.items.length ? (
          <>
            <Table
              caption="Funcionários"
              head={
                <>
                  <Th>Nome</Th>
                  <Th>Perfil</Th>
                  <Th>Cinema</Th>
                  <Th>Acesso</Th>
                  <Th>Última entrada</Th>
                </>
              }
            >
              {list.data.items.map((u) => (
                <tr key={u.id} className={`hover:bg-white/5 ${u.active ? "" : "opacity-60"}`}>
                  <Td>
                    <button className="font-semibold text-zap hover:underline" onClick={() => setOpenId(u.id)}>
                      {u.name}
                    </button>
                    <span className="block text-xs text-muted">{u.email}</span>
                  </Td>
                  <Td>{ROLE_LABEL[u.role]}</Td>
                  <Td>{u.cinema?.name ?? "—"}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {!u.active && <Tag tone="bg-danger/20 text-red-200">Desactivado</Tag>}
                      {u.lockedUntil && <Tag tone="bg-warn/15 text-warn">Bloqueado (tentativas)</Tag>}
                      {u.hasPin && <Tag>PIN</Tag>}
                      {u.hasPassword && <Tag>Palavra-passe</Tag>}
                    </span>
                  </Td>
                  <Td>{when(u.lastLoginAt)}</Td>
                </tr>
              ))}
            </Table>
            <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        ) : (
          <Empty>Nenhum funcionário encontrado.</Empty>
        )}
      </section>

      <Modal open={creating} title="Novo funcionário" onClose={() => setCreating(false)}>
        {creating && (
          <CreateForm
            roles={roles}
            onDone={(name) => {
              setCreating(false);
              setOk(`${name} foi criado.`);
              list.reload();
            }}
          />
        )}
      </Modal>
      <Modal open={openId !== null} title="Funcionário" onClose={() => setOpenId(null)} wide>
        {openId && <StaffView id={openId} roles={roles} onChanged={list.reload} />}
      </Modal>
    </div>
  );
}

function CreateForm({ roles, onDone }: { roles: Role[]; onDone: (name: string) => void }) {
  const { api, user } = useAuth();
  const cinemas = useCinemas();
  const [form, setForm] = useState({ name: "", email: "", phone: "", role: roles[0], cinemaId: "", pin: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinRequired = form.role === "STAFF_DOOR" || form.role === "STAFF_BAR";
  const passwordRequired = form.role === "BOX_OFFICE" || form.role === "MANAGER" || form.role === "ADMIN";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/admin/users", {
        body: {
          ...form,
          cinemaId: user?.role === "ADMIN" && form.role !== "ADMIN" ? form.cinemaId : undefined,
          phone: form.phone || undefined,
          pin: form.pin || undefined,
          password: form.password || undefined,
        },
      });
      onDone(form.name);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Nome">
        <input className="field" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email (para entrar)">
          <input className="field" type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Telemóvel (opcional)">
          <input className="field" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Perfil" hint={NEEDS[form.role]}>
          <select className="field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        {user?.role === "ADMIN" && form.role !== "ADMIN" && (
          <Field label="Cinema">
            <select className="field" required value={form.cinemaId} onChange={(e) => setForm({ ...form, cinemaId: e.target.value })}>
              <option value="">Escolhe…</option>
              {cinemas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`PIN de 6 dígitos${pinRequired ? "" : " (opcional)"}`}>
          <input
            className="field font-mono tracking-widest"
            inputMode="numeric"
            autoComplete="off"
            required={pinRequired}
            pattern="\d{6}"
            maxLength={6}
            value={form.pin}
            onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, "") })}
          />
        </Field>
        <Field label={`Palavra-passe${passwordRequired ? "" : " (opcional)"}`} hint="Pelo menos 10 caracteres.">
          <input className="field" type="password" autoComplete="new-password" required={passwordRequired} minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <button className="btn btn-primary w-full" disabled={busy}>
        {busy ? "A criar…" : "Criar funcionário"}
      </button>
    </form>
  );
}

function StaffView({ id, roles, onChanged }: { id: string; roles: Role[]; onChanged: () => void }) {
  const { api, user } = useAuth();
  const cinemas = useCinemas();
  const { data: u, error, reload } = useApiData<StaffDetail>(`/admin/users/${id}`);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [edit, setEdit] = useState<{ name: string; phone: string; role: Role; cinemaId: string; password: string } | null>(null);
  const [pin, setPin] = useState("");

  if (!u) return error ? <ErrorNote>{error}</ErrorNote> : <Loading className="h-64" />;
  const self = u.id === user?.id;

  async function run(path: string, body: unknown, ok: string, method: "POST" | "PATCH" = "POST") {
    setMsg({});
    try {
      await api(path, { method, body });
      setMsg({ ok });
      reload();
      onChanged();
      return true;
    } catch (e) {
      setMsg({ error: messageOf(e) });
      return false;
    }
  }

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xl font-bold">{u.name}</p>
          <p className="text-muted">
            {u.email} · {ROLE_LABEL[u.role]} · {u.cinema?.name ?? "sem cinema"}
          </p>
          <p className="text-xs text-muted">
            Criado {when(u.createdAt, true)} · última entrada {when(u.lastLoginAt)}
          </p>
        </div>
        <span className="flex flex-wrap gap-1">
          {u.active ? <Tag tone="bg-ok/15 text-ok">Activo</Tag> : <Tag tone="bg-danger/20 text-red-200">Desactivado</Tag>}
          {u.lockedUntil && <Tag tone="bg-warn/15 text-warn">Bloqueado até {when(u.lockedUntil)}</Tag>}
        </span>
      </div>
      <OkNote>{msg.ok}</OkNote>
      <ErrorNote>{msg.error}</ErrorNote>

      {u.canManage ? (
        <>
          <div className="flex flex-wrap gap-2">
            {!edit && (
              <button className="btn min-h-10" onClick={() => setEdit({ name: u.name, phone: u.phone ?? "", role: u.role, cinemaId: u.cinema?.id ?? "", password: "" })}>
                Editar
              </button>
            )}
            {u.lockedUntil && (
              <button className="btn min-h-10" onClick={() => void run(`/admin/users/${id}/unlock`, {}, "Conta desbloqueada.")}>
                Desbloquear
              </button>
            )}
            {!self && (
              <button
                className={`btn min-h-10 ${u.active ? "border-danger/60 text-red-200" : ""}`}
                onClick={() => void run(`/admin/users/${id}/active`, { active: !u.active }, u.active ? "Funcionário desactivado. As sessões abertas terminaram." : "Funcionário activado.")}
              >
                {u.active ? "Desactivar" : "Activar"}
              </button>
            )}
          </div>

          {edit && (
            <form
              className="space-y-3 rounded-xl border border-line p-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const done = await run(
                  `/admin/users/${id}`,
                  {
                    name: edit.name,
                    phone: edit.phone || undefined,
                    role: edit.role,
                    cinemaId: user?.role === "ADMIN" && edit.role !== "ADMIN" ? edit.cinemaId || undefined : undefined,
                    password: edit.password || undefined,
                  },
                  "Alterações guardadas.",
                  "PATCH",
                );
                if (done) setEdit(null);
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nome">
                  <input className="field" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                </Field>
                <Field label="Telemóvel">
                  <input className="field" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
                </Field>
                <Field label="Perfil" hint={NEEDS[edit.role]}>
                  <select className="field" value={edit.role} disabled={self} onChange={(e) => setEdit({ ...edit, role: e.target.value as Role })}>
                    {(roles.includes(edit.role) ? roles : [edit.role, ...roles]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                </Field>
                {user?.role === "ADMIN" && edit.role !== "ADMIN" && (
                  <Field label="Cinema">
                    <select className="field" value={edit.cinemaId} disabled={self} onChange={(e) => setEdit({ ...edit, cinemaId: e.target.value })}>
                      <option value="">Escolhe…</option>
                      {cinemas.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Nova palavra-passe (opcional)" hint="Mudar o perfil ou a palavra-passe termina as sessões abertas.">
                  <input className="field" type="password" autoComplete="new-password" minLength={10} value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} />
                </Field>
              </div>
              <div className="flex gap-2">
                <button className="btn btn-primary">Guardar</button>
                <button type="button" className="btn" onClick={() => setEdit(null)}>
                  Cancelar
                </button>
              </div>
            </form>
          )}

          <form
            className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(`/admin/users/${id}/pin`, { pin }, "PIN reposto. Comunica-o ao funcionário pessoalmente.")) setPin("");
            }}
          >
            <Field label={u.hasPin ? "Repor PIN (6 dígitos)" : "Definir PIN (6 dígitos)"}>
              <input
                className="field w-40 font-mono tracking-widest"
                inputMode="numeric"
                autoComplete="off"
                pattern="\d{6}"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            <button className="btn min-h-11" disabled={pin.length !== 6}>
              {u.hasPin ? "Repor PIN" : "Definir PIN"}
            </button>
          </form>
        </>
      ) : (
        <p className="text-muted">Só o administrador pode alterar este funcionário.</p>
      )}

      <section>
        <h3 className="mb-2 border-b border-line pb-1 text-sm">Registo de actividade</h3>
        {u.activity.length ? (
          <ul className="max-h-60 space-y-1 overflow-y-auto">
            {u.activity.map((a) => (
              <li key={a.id}>
                {when(a.createdAt, true)} · <strong>{ACTION[a.action] ?? a.action}</strong> · <span className="text-muted">{a.entity}</span>
                {a.reason && <span className="text-muted"> · “{a.reason}”</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Sem acções registadas.</p>
        )}
      </section>
      {u.scans.length > 0 && (
        <section>
          <h3 className="mb-2 border-b border-line pb-1 text-sm">Leituras de QR</h3>
          <ul className="max-h-60 space-y-1 overflow-y-auto">
            {u.scans.map((s) => (
              <li key={s.id}>
                {when(s.scannedAt, true)} · {s.post} · {s.code ?? "—"} · {s.result}
                {s.admitted ? ` · ${s.admitted} entradas` : ""}
                {s.offline && " · offline"}
                {s.conflict && <Tag tone="ml-1 bg-warn/20 text-warn">conflito</Tag>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
