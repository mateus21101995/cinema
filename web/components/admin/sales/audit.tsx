"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { ROLE_LABEL } from "../nav";
import { CinemaSelect } from "./filters";
import type { AuditRow, Page } from "./types";
import { ACTION, Empty, ErrorNote, Field, PageTitle, Pager, query, Table, Td, Th, useApiData, when } from "./ui";

/** Mostra "antes → depois" de forma legível (campo: valor). */
function Change({ before, after }: { before: unknown; after: unknown }) {
  const fmt = (v: unknown) =>
    v && typeof v === "object"
      ? Object.entries(v as Record<string, unknown>)
          .map(([k, x]) => `${k}: ${x === null ? "—" : typeof x === "object" ? JSON.stringify(x) : String(x)}`)
          .join(", ")
      : v === undefined || v === null
        ? ""
        : String(v);
  const b = fmt(before);
  const a = fmt(after);
  if (!a && !b) return null;
  return (
    <span className="block text-xs break-words text-muted">
      {b && <span className="text-red-200/80">{b}</span>}
      {b && a && " → "}
      {a && <span className="text-lime-200/80">{a}</span>}
    </span>
  );
}

/** Auditoria (cap. 12): quem, quando, o quê, valor anterior e novo. */
export function AuditPage() {
  const [filters, setFilters] = useState({ action: "", entity: "", entityId: "", actorId: "", from: "", to: "", cinemaId: "" });
  const [draft, setDraft] = useState({ action: "", entityId: "" });
  const [page, setPage] = useState(1);
  const list = useApiData<Page<AuditRow> & { entities: string[] }>(`/admin/audit${query({ ...filters, page })}`);
  const set = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setPage(1);
  };

  return (
    <div>
      <PageTitle title="Auditoria" lead="Todas as acções sensíveis da equipa: quem, quando, o quê, valor anterior e novo." />
      <form
        className="panel mb-4 flex flex-wrap items-end gap-3 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          set({ action: draft.action.trim(), entityId: draft.entityId.trim() });
        }}
      >
        <Field label="Acção contém">
          <input className="field min-h-10 w-44" value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value })} placeholder="ex.: refund" />
        </Field>
        <Field label="Entidade">
          <select className="field min-h-10 w-auto" value={filters.entity} onChange={(e) => set({ entity: e.target.value })}>
            <option value="">Todas</option>
            {(list.data?.entities ?? []).map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Id da entidade">
          <input className="field min-h-10 w-52" value={draft.entityId} onChange={(e) => setDraft({ ...draft, entityId: e.target.value })} />
        </Field>
        <Field label="De">
          <input type="date" className="field min-h-10 w-auto" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        </Field>
        <Field label="Até">
          <input type="date" className="field min-h-10 w-auto" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        </Field>
        <CinemaSelect value={filters.cinemaId} onChange={(cinemaId) => set({ cinemaId })} />
        <button className="btn btn-primary min-h-10">Filtrar</button>
        {filters.actorId && (
          <button type="button" className="btn min-h-10" onClick={() => set({ actorId: "" })}>
            Todos os utilizadores
          </button>
        )}
      </form>
      <ErrorNote>{list.error}</ErrorNote>
      <section className="panel p-2">
        {!list.data ? (
          <Loading className="h-64" />
        ) : list.data.items.length ? (
          <>
            <Table
              caption="Registo de auditoria"
              head={
                <>
                  <Th>Quando</Th>
                  <Th>Quem</Th>
                  <Th>O quê</Th>
                  <Th>Motivo</Th>
                </>
              }
            >
              {list.data.items.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">{when(r.createdAt, true)}</Td>
                  <Td>
                    <button className="text-left font-semibold text-zap hover:underline" title="Ver só este utilizador" onClick={() => set({ actorId: r.actor.id })}>
                      {r.actor.name}
                    </button>
                    <span className="block text-xs text-muted">{r.actor.role ? ROLE_LABEL[r.actor.role] : ""}</span>
                  </Td>
                  <Td className="max-w-md">
                    <strong>{ACTION[r.action] ?? r.action}</strong>{" "}
                    <span className="text-xs text-muted">
                      {r.entity} {r.entityId.slice(0, 12)}
                    </span>
                    <Change before={r.before} after={r.after} />
                  </Td>
                  <Td className="max-w-56">{r.reason ?? <span className="text-muted">—</span>}</Td>
                </tr>
              ))}
            </Table>
            <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
          </>
        ) : (
          <Empty>Sem registos com estes filtros.</Empty>
        )}
      </section>
    </div>
  );
}
