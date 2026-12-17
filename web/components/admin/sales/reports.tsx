"use client";

import { useState } from "react";
import { Loading } from "@/components/badges";
import { messageOf } from "@/lib/client-api";
import { CinemaSelect, PeriodPicker } from "./filters";
import type { Report, ReportColumn } from "./types";
import { daysAgo, Empty, ErrorNote, Field, isoDay, kz, num, PageTitle, query, useApiData, useDownload } from "./ui";

type Kind = "sales" | "occupancy" | "payments" | "conflicts";
const KINDS: { kind: Kind; label: string; groups: [string, string][] }[] = [
  {
    kind: "sales",
    label: "Vendas",
    groups: [
      ["day", "Dia"],
      ["movie", "Filme"],
      ["session", "Sessão"],
      ["room", "Sala"],
      ["method", "Método de pagamento"],
      ["channel", "Canal (online / bilheteira)"],
    ],
  },
  {
    kind: "occupancy",
    label: "Ocupação",
    groups: [
      ["session", "Sessão"],
      ["movie", "Filme"],
      ["room", "Sala"],
      ["day", "Dia"],
    ],
  },
  {
    kind: "payments",
    label: "Pagamentos",
    groups: [
      ["method", "Método"],
      ["day", "Dia"],
    ],
  },
  { kind: "conflicts", label: "Conflitos offline", groups: [] },
];

const show = (c: ReportColumn, v: string | number | undefined) => {
  if (v === undefined || v === "") return "";
  if (c.kind === "kz") return kz(Number(v));
  if (c.kind === "int") return num(Number(v));
  if (c.kind === "pct") return `${String(v).replace(".", ",")}%`;
  return String(v);
};

/** Relatórios com exportação CSV (Excel) e PDF (cap. 3.5); conflitos de leituras offline (RN-58). */
export function ReportsPage() {
  const [kind, setKind] = useState<Kind>("sales");
  const [groupBy, setGroupBy] = useState("day");
  const [range, setRange] = useState({ from: daysAgo(29), to: isoDay(new Date()) });
  const [cinemaId, setCinemaId] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const download = useDownload();
  const def = KINDS.find((k) => k.kind === kind)!;
  const group = def.groups.some(([g]) => g === groupBy) ? groupBy : def.groups[0]?.[0];
  const params = { ...range, cinemaId, groupBy: group };
  const { data, error } = useApiData<Report>(`/admin/reports/${kind}${query(params)}`);

  async function exportAs(format: "csv" | "pdf") {
    setExporting(format);
    setExportError(null);
    try {
      await download(`/admin/reports/${kind}${query({ ...params, format })}`, `cinema-${kind}-${group ?? "leituras"}-${range.from}-a-${range.to}.${format}`);
    } catch (e) {
      setExportError(messageOf(e));
    } finally {
      setExporting(null);
    }
  }

  return (
    <div>
      <PageTitle title="Relatórios" lead="Escolhe o relatório e o período; exporta para Excel (CSV) ou PDF.">
        <button className="btn" disabled={!!exporting} onClick={() => void exportAs("csv")}>
          {exporting === "csv" ? "A exportar…" : "Exportar CSV"}
        </button>
        <button className="btn" disabled={!!exporting} onClick={() => void exportAs("pdf")}>
          {exporting === "pdf" ? "A exportar…" : "Exportar PDF"}
        </button>
      </PageTitle>
      <div className="panel mb-4 flex flex-wrap items-end gap-3 p-3">
        <div role="tablist" aria-label="Relatório" className="flex flex-wrap gap-1">
          {KINDS.map((k) => (
            <button key={k.kind} role="tab" aria-selected={kind === k.kind} onClick={() => setKind(k.kind)} className={`chip ${kind === k.kind ? "border-zap text-zap" : ""}`}>
              {k.label}
            </button>
          ))}
        </div>
        {def.groups.length > 0 && (
          <Field label="Agrupar por">
            <select className="field min-h-10 w-auto" value={group} onChange={(e) => setGroupBy(e.target.value)}>
              {def.groups.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        )}
        <PeriodPicker from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <CinemaSelect value={cinemaId} onChange={setCinemaId} />
      </div>
      <div className="mb-3 space-y-2">
        <ErrorNote>{exportError ?? error}</ErrorNote>
      </div>
      <section className="panel p-4">
        {!data ? (
          <Loading className="h-64" />
        ) : (
          <>
            <h2 className="text-lg">{data.title}</h2>
            <p className="mb-3 text-sm text-muted">
              {data.cinema} · {data.from} a {data.to}
              {kind === "conflicts" && " · o mesmo bilhete lido em dois postos sem internet (RN-58)"}
            </p>
            {data.rows.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <caption className="sr-only">{data.title}</caption>
                  <thead className="border-b border-line text-xs text-muted uppercase">
                    <tr>
                      {data.columns.map((c, i) => (
                        <th key={c.key} scope="col" className={`px-3 py-2 ${i ? "text-right" : "text-left"}`}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {data.rows.map((r, n) => (
                      <tr key={n}>
                        {data.columns.map((c, i) => (
                          <td key={c.key} className={`px-3 py-2 ${i ? "text-right tabular-nums" : ""}`}>
                            {show(c, r[c.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-line font-semibold">
                    <tr>
                      {data.columns.map((c, i) => (
                        <td key={c.key} className={`px-3 py-2 ${i ? "text-right tabular-nums" : ""}`}>
                          {show(c, data.totals[c.key])}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <Empty>Sem dados neste período.</Empty>
            )}
          </>
        )}
      </section>
    </div>
  );
}
