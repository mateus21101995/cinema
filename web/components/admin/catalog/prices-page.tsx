"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { date, kz, TICKET, time, WEEKDAY } from "@/lib/format";
import type { Format, TicketType } from "@/lib/types";
import { Badge, CinemaSelect, Dialog, ErrorNotice, Field, FORMAT_LABEL, FORMATS, Notice, PageHeader, dayFromNow, useAction, useAdminData, useCinemas } from "./kit";

const TICKETS: TicketType[] = ["NORMAL", "STUDENT", "CHILD", "SENIOR"];
type RuleState = "CURRENT" | "SCHEDULED" | "ENDED";
const STATE: Record<RuleState, { label: string; tone: "ok" | "warn" | "line" }> = {
  CURRENT: { label: "Em vigor", tone: "ok" },
  SCHEDULED: { label: "Agendado", tone: "warn" },
  ENDED: { label: "Terminado", tone: "line" },
};

interface PriceRule {
  id: string;
  cinemaId: string;
  cinemaName: string;
  format: Format;
  ticketType: TicketType;
  weekday: number | null;
  amount: number;
  validFrom: string;
  validTo: string | null;
  state: RuleState;
}

type PriceTable = Partial<Record<TicketType, number>>;
interface Preview {
  date: string;
  weekday: number;
  formats: Record<Format, PriceTable>;
  vipSeat: Record<"F2D" | "F3D", PriceTable>;
  vipPolicy: { mode: "VIP_TABLE" | "SURCHARGE"; surcharge: number };
  serviceFee: number;
}

const dayLabel = (w: number | null) => (w === null ? "Todos os dias" : WEEKDAY[w]);
const when = (iso: string) => `${date(iso)}, ${time(iso)}`;

/** Tabela de preços por cinema (RN-20): as regras não se editam, cria-se uma nova a partir de uma data. */
export function PricesPage() {
  const cinemas = useCinemas();
  const [picked, setPicked] = useState("");
  const cinemaId = picked || cinemas.data?.[0]?.id || "";
  const [history, setHistory] = useState(false);
  const [day, setDay] = useState(dayFromNow(0));
  const [editing, setEditing] = useState<Partial<PriceRule> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const action = useAction();

  const list = useAdminData<{ items: PriceRule[]; serviceFee: number }>(cinemaId ? `/admin/prices?cinemaId=${cinemaId}${history ? "&history=true" : ""}` : null);
  const preview = useAdminData<Preview>(cinemaId && day ? `/admin/prices/preview?cinemaId=${cinemaId}&date=${day}` : null);
  const reload = () => {
    list.reload();
    preview.reload();
  };

  async function remove(rule: PriceRule) {
    const r = await action.run<{ removed: boolean; ended: boolean }>(`/admin/prices/${rule.id}`, { method: "DELETE" });
    if (!r) return;
    setNotice(r.removed ? "Preço agendado apagado: volta a valer o anterior." : "Preço terminado agora. A linha fica sem preço até criares outro.");
    reload();
  }

  return (
    <>
      <PageHeader
        title="Preços"
        description="Um preço nunca é alterado: crias um novo a partir de uma data e o anterior termina nessa data. Os pedidos já feitos mantêm o preço com que foram feitos (RN-26)."
      >
        <button className="btn btn-primary" disabled={!cinemaId} onClick={() => setEditing({})}>
          Novo preço
        </button>
      </PageHeader>

      <div className="panel mb-4 flex flex-wrap items-end gap-3 p-3">
        <div className="w-64">
          <CinemaSelect cinemas={cinemas.data} value={cinemaId} onChange={setPicked} />
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} className="size-5 accent-zap" />
          Mostrar preços terminados
        </label>
        {list.data && <p className="ml-auto pb-2 text-sm text-muted">Taxa de serviço por pedido: {kz(list.data.serviceFee)} (em Configurações)</p>}
      </div>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      <ErrorNotice error={action.error} className="mb-4" />
      {(cinemas.error || list.error) && <Notice tone="error">{cinemas.error || list.error}</Notice>}

      <section className="panel mb-6 p-4" aria-labelledby="preview-title">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="preview-title" className="text-lg">
              Preços de um dia
            </h2>
            <p className="text-sm text-muted">O que o site cobra nesse dia. A regra do próprio dia da semana ganha à regra de todos os dias.</p>
          </div>
          <Field label="Dia" className="w-44">
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="field text-sm" />
          </Field>
        </div>
        {preview.error && <Notice tone="error">{preview.error}</Notice>}
        {preview.data && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-120 text-sm">
              <caption className="sr-only">Preços de {dayLabel(preview.data.weekday)}</caption>
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2 font-normal">{WEEKDAY[preview.data.weekday]}</th>
                  {TICKETS.map((t) => (
                    <th key={t} className="py-2 text-right font-normal">
                      {TICKET[t].label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {FORMATS.map((f) => (
                  <tr key={f}>
                    <th className="py-2 text-left font-semibold">Sessão {FORMAT_LABEL[f]}</th>
                    {TICKETS.map((t) => (
                      <td key={t} className="py-2 text-right tabular-nums">
                        {preview.data!.formats[f][t] != null ? kz(preview.data!.formats[f][t]!) : <span className="text-red-300">sem preço</span>}
                      </td>
                    ))}
                  </tr>
                ))}
                {(["F2D", "F3D"] as const).map((f) => (
                  <tr key={`vip-${f}`} className="text-muted">
                    <th className="py-2 text-left font-normal">Lugar VIP em sala {FORMAT_LABEL[f]}</th>
                    {TICKETS.map((t) => (
                      <td key={t} className="py-2 text-right tabular-nums">
                        {preview.data!.vipSeat[f][t] != null ? kz(preview.data!.vipSeat[f][t]!) : "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              Lugares VIP em salas normais:{" "}
              {preview.data.vipPolicy.mode === "VIP_TABLE" ? "pagam a tabela VIP" : `pagam o preço da sala mais ${kz(preview.data.vipPolicy.surcharge)}`} (em Configurações).
            </p>
          </div>
        )}
      </section>

      {!list.data && !list.error && <Loading className="h-48" />}
      {list.data && !list.data.items.length && <p className="text-muted">Este cinema ainda não tem preços. Sem preço, as sessões não se vendem.</p>}

      <div className="space-y-5">
        {FORMATS.map((f) => {
          const rules = (list.data?.items ?? []).filter((r) => r.format === f);
          if (!rules.length) return null;
          return (
            <section key={f} aria-label={`Sessões ${FORMAT_LABEL[f]}`}>
              <h2 className="mb-2 text-sm font-semibold text-muted">Sessões {FORMAT_LABEL[f]}</h2>
              <ul className="panel divide-y divide-line">
                {rules.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                    <span className="w-28 font-semibold">{TICKET[r.ticketType].label}</span>
                    <span className="w-36 text-sm text-muted">{dayLabel(r.weekday)}</span>
                    <span className="w-28 text-right font-semibold tabular-nums">{kz(r.amount)}</span>
                    <span className="min-w-48 flex-1 text-xs text-muted">
                      desde {when(r.validFrom)}
                      {r.validTo && ` · até ${when(r.validTo)}`}
                    </span>
                    <Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge>
                    {r.state !== "ENDED" && (
                      <span className="flex gap-1.5">
                        <button className="btn min-h-9 px-3" onClick={() => setEditing({ format: r.format, ticketType: r.ticketType, weekday: r.weekday, amount: r.amount })}>
                          Alterar
                        </button>
                        <button className="btn min-h-9 border-danger/60 px-3 text-red-300" disabled={action.pending} onClick={() => remove(r)}>
                          {r.state === "SCHEDULED" ? "Apagar" : "Terminar"}
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {editing && cinemaId && (
        <PriceForm
          cinemaId={cinemaId}
          initial={editing}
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

function PriceForm({ cinemaId, initial, onClose, onSaved }: { cinemaId: string; initial: Partial<PriceRule>; onClose: () => void; onSaved: (msg: string) => void }) {
  const [form, setForm] = useState({
    format: initial.format ?? ("F2D" as Format),
    ticketType: initial.ticketType ?? ("NORMAL" as TicketType),
    weekday: initial.weekday == null ? "" : String(initial.weekday),
    amount: initial.amount != null ? String(initial.amount) : "",
    validFrom: "",
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const { run, pending, error } = useAction();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await run<{ closed: number; replaced: number }>("/admin/prices", {
      body: {
        cinemaId,
        format: form.format,
        ticketType: form.ticketType,
        weekday: form.weekday === "" ? null : Number(form.weekday),
        amount: Number(form.amount),
        ...(form.validFrom ? { validFrom: form.validFrom } : {}),
      },
    });
    if (!r) return;
    const start = form.validFrom ? `a partir de ${form.validFrom.replace("T", " às ")}` : "a partir de agora";
    onSaved(`Preço gravado, ${start}.${r.closed ? " O preço anterior termina nessa data." : ""}${r.replaced ? " Substituiu um preço que estava agendado." : ""}`);
  }

  return (
    <Dialog open title="Novo preço" onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Formato da sessão">
          <select value={form.format} onChange={set("format")} className="field">
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bilhete">
          <select value={form.ticketType} onChange={set("ticketType")} className="field">
            {TICKETS.map((t) => (
              <option key={t} value={t}>
                {TICKET[t].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Dia da semana" hint="Um dia concreto ganha a “Todos os dias”.">
          <select value={form.weekday} onChange={set("weekday")} className="field">
            <option value="">Todos os dias</option>
            {WEEKDAY.map((w, i) => (
              <option key={i} value={i}>
                {w}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Preço (Kz)">
          <input type="number" min={0} max={1_000_000} step={1} value={form.amount} onChange={set("amount")} required className="field" />
        </Field>
        <Field label="A partir de (opcional)" hint="Vazio = já. Não pode ser no passado." className="sm:col-span-2">
          <input type="datetime-local" value={form.validFrom} onChange={set("validFrom")} className="field" />
        </Field>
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
