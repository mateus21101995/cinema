"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { Badge, ErrorNotice, Field, Notice, PageHeader, useAction, useAdminData } from "./kit";

type Value = number | boolean | string;

interface Setting {
  key: string;
  value: Value;
  default: Value;
  type: "number" | "boolean" | "string";
  options: string[] | null;
  range: [number, number] | null;
  env: string | null;
  source: "database" | "env" | "default";
}

/** Nome e explicação de cada chave (as regras RN-xx são as do documento do sistema). */
const INFO: Record<string, { label: string; hint?: string; unit?: string }> = {
  "hold.minutes": { label: "Reserva de lugares", unit: "min", hint: "Tempo para pagar antes de os lugares voltarem a ficar livres (RN-10)." },
  "hold.expressExtensionMinutes": { label: "Prolongamento no Multicaixa Express", unit: "min", hint: "Tempo extra enquanto o cliente confirma no telemóvel (RN-16)." },
  "hold.referenceMinutes": { label: "Reserva com pagamento por referência", unit: "min", hint: "RN-16." },
  "hold.referenceCloseBeforeMinutes": { label: "Fim do pagamento por referência", unit: "min antes da sessão", hint: "RN-16." },
  "order.maxSeats": { label: "Lugares por pedido", unit: "lugares", hint: "Máximo num só pedido (RN-12)." },
  "order.serviceFee": { label: "Taxa de serviço", unit: "Kz", hint: "Por pedido online (RN-23)." },
  "sales.closeAfterStartMinutes": { label: "Fim da venda online", unit: "min depois do início", hint: "RN-03." },
  "session.almostFullPercent": { label: "Sessão quase cheia", unit: "%", hint: "A partir desta ocupação o site avisa (RN-06)." },
  "seats.accessibleReleaseMinutes": { label: "Libertação de lugares acessíveis", unit: "min antes da sessão", hint: "RN-18." },
  "snacks.closeBeforeMinutes": { label: "Fim da venda de snacks online", unit: "min antes da sessão", hint: "RN-60." },
  "reservation.closeBeforeMinutes": { label: "Fim das reservas (pagar na bilheteira)", unit: "min antes da sessão", hint: "Cap. 10.5." },
  "payments.expressTimeoutSeconds": { label: "Espera pelo Multicaixa Express", unit: "s", hint: "RN-34." },
  "payments.maxFailures": { label: "Tentativas de pagamento", unit: "falhas", hint: "Depois disto o pedido falha e os lugares ficam livres (RN-35)." },
  "payments.express.enabled": { label: "Aceitar Multicaixa Express" },
  "payments.reference.enabled": { label: "Aceitar pagamento por referência" },
  "pricing.vipSeatMode": { label: "Lugares VIP em salas normais", hint: "Tabela VIP do cinema, ou preço da sala mais um acréscimo." },
  "pricing.vipSeatSurchargeKz": { label: "Acréscimo por lugar VIP", unit: "Kz", hint: "Só quando os lugares VIP pagam acréscimo." },
  "refunds.approvalAboveKz": { label: "Reembolsos com aprovação", unit: "Kz", hint: "Acima deste valor um gestor tem de aprovar (RN-46)." },
  "exchange.untilMinutesBefore": { label: "Trocas até", unit: "min antes da sessão", hint: "RN-40." },
  "cancel.untilMinutesBefore": { label: "Cancelamentos até", unit: "min antes da sessão", hint: "RN-42." },
  "cancel.destination": { label: "Destino do dinheiro ao cancelar", hint: "RN-42." },
  "points.perKz": { label: "Cinema Fã: Kz por ponto", unit: "Kz", hint: "1 ponto por cada X Kz gastos (RN-70)." },
  "points.redeemBlock": { label: "Cinema Fã: pontos por desconto", unit: "pontos", hint: "RN-71." },
  "points.redeemValueKz": { label: "Cinema Fã: valor do desconto", unit: "Kz", hint: "Por cada bloco de pontos (RN-71)." },
  "points.validityMonths": { label: "Cinema Fã: validade dos pontos", unit: "meses" },
  "reminder.hoursBefore": { label: "Lembrete da sessão", unit: "horas antes", hint: "Cap. 3.6." },
  "legal.termsVersion": { label: "Versão dos termos", hint: "Muda-a quando alterares os termos: fica registada em cada pedido." },
  "legal.terms": { label: "Termos e condições", hint: "Mostrados no checkout. Têm de ser revistos pelo jurídico." },
  "legal.privacy": { label: "Política de privacidade" },
};

const OPTION_LABEL: Record<string, string> = {
  VIP_TABLE: "Pagam a tabela VIP",
  SURCHARGE: "Pagam a sala + acréscimo",
  ACCOUNT_CREDIT: "Crédito na conta do cliente",
  ORIGINAL_METHOD: "Devolução pelo meio de pagamento",
};

const GROUPS: { title: string; prefixes: string[] }[] = [
  { title: "Reservas e venda", prefixes: ["hold.", "order.", "sales.", "session.", "seats.", "snacks.", "reservation."] },
  { title: "Pagamentos", prefixes: ["payments."] },
  { title: "Preços", prefixes: ["pricing."] },
  { title: "Trocas, cancelamentos e reembolsos", prefixes: ["refunds.", "exchange.", "cancel."] },
  { title: "Cinema Fã e lembretes", prefixes: ["points.", "reminder."] },
  { title: "Textos legais", prefixes: ["legal."] },
];

const SOURCE = { database: "Alterado aqui", env: "Do .env", default: "Por omissão" } as const;
const show = (v: Value) => (typeof v === "boolean" ? (v ? "sim" : "não") : typeof v === "string" ? (OPTION_LABEL[v] ?? (v.length > 40 ? `${v.slice(0, 40)}…` : v)) : String(v));

/** Configurações do sistema (cap. 13): o valor gravado aqui tem prioridade sobre o .env. Só o administrador. */
export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const { data, error, reload } = useAdminData<{ items: Setting[] }>(isAdmin ? "/admin/settings" : null);
  const [draft, setDraft] = useState<Record<string, Value>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const save = useAction();
  const reset = useAction();

  if (user && !isAdmin) return <Notice tone="warn">Só o administrador altera as configurações.</Notice>;

  const items = data?.items ?? [];
  const changed = Object.entries(draft).filter(([key, value]) => items.find((s) => s.key === key)?.value !== value);
  const valueOf = (s: Setting) => (s.key in draft ? draft[s.key] : s.value);
  const edit = (key: string, value: Value) => setDraft((d) => ({ ...d, [key]: value }));
  const grouped = GROUPS.map((g) => ({ ...g, items: items.filter((s) => g.prefixes.some((p) => s.key.startsWith(p))) }));
  const rest = items.filter((s) => !GROUPS.some((g) => g.prefixes.some((p) => s.key.startsWith(p))));
  if (rest.length) grouped.push({ title: "Outras", prefixes: [], items: rest });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!changed.length) return;
    const r = await save.run("/admin/settings", { method: "PUT", body: { values: Object.fromEntries(changed) } });
    if (!r) return;
    setDraft({});
    setNotice(changed.length === 1 ? "Configuração gravada." : `${changed.length} configurações gravadas.`);
    reload();
  }

  async function restore(s: Setting) {
    if (!(await reset.run(`/admin/settings/${encodeURIComponent(s.key)}`, { method: "DELETE" }))) return;
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== s.key)));
    setNotice(`“${INFO[s.key]?.label ?? s.key}” voltou ao valor ${s.env && s.source !== "default" ? "do .env" : "por omissão"}.`);
    reload();
  }

  return (
    <form onSubmit={submit}>
      <PageHeader title="Configurações" description="Regras do sistema. O que gravares aqui tem prioridade sobre o .env; cada alteração fica na auditoria.">
        {changed.length > 0 && (
          <button type="button" className="btn" onClick={() => setDraft({})}>
            Descartar
          </button>
        )}
        <button disabled={save.pending || !changed.length} className="btn btn-primary">
          {save.pending ? "A gravar…" : changed.length ? `Gravar ${changed.length} ${changed.length === 1 ? "alteração" : "alterações"}` : "Sem alterações"}
        </button>
      </PageHeader>

      {notice && (
        <Notice tone="ok" className="mb-4">
          {notice}
        </Notice>
      )}
      <ErrorNotice error={save.error || reset.error} className="mb-4" />
      {error && <Notice tone="error">{error}</Notice>}
      {!data && !error && <Loading className="h-64" />}

      <div className="space-y-6">
        {grouped
          .filter((g) => g.items.length)
          .map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h2 className="mb-2 text-sm font-semibold text-muted">{g.title}</h2>
              <ul className="panel divide-y divide-line">
                {g.items.map((s) => {
                  const info = INFO[s.key] ?? { label: s.key };
                  const value = valueOf(s);
                  const dirty = s.key in draft && draft[s.key] !== s.value;
                  const long = s.type === "string" && !s.options && s.key !== "legal.termsVersion";
                  return (
                    <li key={s.key} className={`grid gap-3 p-3 ${long ? "" : "md:grid-cols-[1fr_18rem]"} ${dirty ? "bg-zap/5" : ""}`}>
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-semibold">
                          {info.label}
                          <Badge tone={s.source === "database" ? "zap" : "line"}>{SOURCE[s.source]}</Badge>
                          {dirty && <Badge tone="warn">Por gravar</Badge>}
                        </p>
                        {info.hint && <p className="text-xs text-muted">{info.hint}</p>}
                        <p className="mt-1 text-xs text-muted">
                          <code>{s.key}</code>
                          {s.env && <> · .env: <code>{s.env}</code></>} · por omissão: {show(s.default)}
                          {s.source === "database" && (
                            <>
                              {" · "}
                              <button type="button" className="underline hover:text-slate-100" disabled={reset.pending} onClick={() => restore(s)}>
                                repor
                              </button>
                            </>
                          )}
                        </p>
                      </div>
                      <SettingInput setting={s} label={info.label} unit={info.unit} long={long} value={value} onChange={(v) => edit(s.key, v)} />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
      </div>
    </form>
  );
}

function SettingInput({ setting: s, label, unit, long, value, onChange }: { setting: Setting; label: string; unit?: string; long: boolean; value: Value; onChange: (v: Value) => void }) {
  if (s.type === "boolean") {
    return (
      <label className="flex min-h-11 items-center gap-2 text-sm md:justify-end">
        <input type="checkbox" checked={value as boolean} onChange={(e) => onChange(e.target.checked)} className="size-5 accent-zap" />
        {value ? "Sim" : "Não"}
      </label>
    );
  }
  if (s.options) {
    return (
      <select aria-label={label} value={value as string} onChange={(e) => onChange(e.target.value)} className="field text-sm">
        {s.options.map((o) => (
          <option key={o} value={o}>
            {OPTION_LABEL[o] ?? o}
          </option>
        ))}
      </select>
    );
  }
  if (s.type === "number") {
    return (
      <Field label={unit ?? "Valor"} className="md:text-right">
        <input
          type="number"
          step={1}
          min={s.range?.[0]}
          max={s.range?.[1]}
          value={String(value)}
          // Campo vazio fica como NaN e a API recusa-o com a mensagem do intervalo.
          onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          required
          className="field text-right tabular-nums"
        />
      </Field>
    );
  }
  if (long) {
    return <textarea aria-label={label} value={value as string} onChange={(e) => onChange(e.target.value)} rows={8} required className="field py-2 font-mono text-xs" />;
  }
  return <input aria-label={label} value={value as string} onChange={(e) => onChange(e.target.value)} required className="field text-sm" />;
}
