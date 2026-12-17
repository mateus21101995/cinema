"use client";

import { useState } from "react";
import { kz, num } from "./ui";

/**
 * Gráficos simples em SVG, com as cores do cap. 2 validadas contra o fundo dos cartões
 * (#111826): Online = azul ZAP, Bilheteira = verde. Cada gráfico tem legenda, valores
 * no tooltip e uma tabela com os mesmos números (para leitores de ecrã e impressão).
 */
export const SERIES = { online: "#00A6E8", boxOffice: "#00AC74" } as const;

const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(".", ",")} M` : n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n));
const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v)!;
};
const dayLabel = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;

/** Receita por dia, barras empilhadas Online + Bilheteira. */
export function RevenueByDay({ series }: { series: { day: string; online: number; boxOffice: number; revenue: number; tickets: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 220;
  const pad = { l: 52, r: 8, t: 12, b: 26 };
  const max = niceMax(Math.max(...series.map((s) => s.revenue), 0));
  const step = (W - pad.l - pad.r) / Math.max(series.length, 1);
  const bw = Math.max(4, Math.min(36, step * 0.6));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(series.length / 10);
  const h = hover !== null ? series[hover] : null;

  return (
    <figure>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <Legend color={SERIES.online} label="Online" />
        <Legend color={SERIES.boxOffice} label="Bilheteira" />
        <span className="ml-auto min-h-4 text-slate-200" aria-live="polite">
          {h ? `${dayLabel(h.day)}: ${kz(h.revenue)} · ${num(h.tickets)} bilhetes (online ${kz(h.online)}, bilheteira ${kz(h.boxOffice)})` : "Passa o rato ou o foco sobre um dia"}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="group" aria-label="Receita por dia, online e bilheteira">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#232c3f" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#9aa5b8">
              {short(t)}
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          const cx = pad.l + step * i + step / 2;
          const x = cx - bw / 2;
          const topOnline = y(s.online);
          const topBox = y(s.online + s.boxOffice);
          const gap = s.online > 0 && s.boxOffice > 0 ? 2 : 0;
          return (
            <g
              key={s.day}
              tabIndex={0}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${dayLabel(s.day)}: ${kz(s.revenue)}`}
              className="outline-none"
            >
              <rect x={pad.l + step * i} y={pad.t} width={step} height={H - pad.t - pad.b} fill={hover === i ? "rgba(255,255,255,0.05)" : "transparent"} />
              {s.online > 0 && <rect x={x} y={topOnline} width={bw} height={y(0) - topOnline} rx={3} fill={SERIES.online} />}
              {s.boxOffice > 0 && <rect x={x} y={topBox} width={bw} height={Math.max(0, topOnline - topBox - gap)} rx={3} fill={SERIES.boxOffice} />}
              {i % labelEvery === 0 && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill="#9aa5b8">
                  {dayLabel(s.day)}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#4b5563" strokeWidth={1} />
      </svg>
      <DataTable
        caption="Receita por dia"
        head={["Dia", "Online", "Bilheteira", "Total", "Bilhetes"]}
        rows={series.map((s) => [dayLabel(s.day), kz(s.online), kz(s.boxOffice), kz(s.revenue), num(s.tickets)])}
      />
    </figure>
  );
}

/** Barras horizontais com o valor escrito ao lado (top filmes, métodos de pagamento). */
export function HBars({ items, format = num, label }: { items: { label: string; value: number; note?: string }[]; format?: (n: number) => string; label: string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  if (!items.length) return <p className="py-6 text-center text-sm text-muted">Sem vendas neste período.</p>;
  return (
    <ul aria-label={label} className="space-y-3">
      {items.map((i) => (
        <li key={i.label} title={`${i.label}: ${format(i.value)}${i.note ? ` · ${i.note}` : ""}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{i.label}</span>
            <span className="shrink-0 font-semibold tabular-nums">{format(i.value)}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-white/5" aria-hidden>
            <div className="h-2 rounded-full bg-zap" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </div>
          {i.note && <p className="mt-0.5 text-xs text-muted">{i.note}</p>}
        </li>
      ))}
    </ul>
  );
}

/** Uma barra dividida em duas partes (online vs bilheteira), com percentagens escritas. */
export function SplitBar({ online, boxOffice }: { online: number; boxOffice: number }) {
  const total = online + boxOffice;
  const pOnline = total ? Math.round((online / total) * 100) : 0;
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-white/5" aria-hidden>
        {online > 0 && <div style={{ width: `${(online / total) * 100}%`, background: SERIES.online }} />}
        {boxOffice > 0 && <div style={{ width: `${(boxOffice / total) * 100}%`, background: SERIES.boxOffice }} />}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="flex items-center gap-2 text-muted">
            <Swatch color={SERIES.online} /> Online
          </dt>
          <dd className="font-semibold tabular-nums">
            {kz(online)} <span className="text-muted">({total ? pOnline : 0}%)</span>
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-2 text-muted">
            <Swatch color={SERIES.boxOffice} /> Bilheteira
          </dt>
          <dd className="font-semibold tabular-nums">
            {kz(boxOffice)} <span className="text-muted">({total ? 100 - pOnline : 0}%)</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

/** Barra de ocupação de uma sessão; a cor muda acima de 85% (RN-06), com texto. */
export function OccupancyBar({ sold, capacity }: { sold: number; capacity: number }) {
  const p = capacity ? Math.round((sold / capacity) * 100) : 0;
  return (
    <div className="flex items-center gap-2" title={`${sold} de ${capacity} lugares`}>
      <div className="h-2 w-24 rounded-full bg-white/5" aria-hidden>
        <div className={`h-2 rounded-full ${p >= 85 ? "bg-warn" : "bg-zap"}`} style={{ width: `${Math.max(p ? 3 : 0, p)}%` }} />
      </div>
      <span className="text-xs tabular-nums">
        {p}% <span className="text-muted">({sold}/{capacity})</span>
      </span>
    </div>
  );
}

const Swatch = ({ color }: { color: string }) => <span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: color }} />;
const Legend = ({ color, label }: { color: string; label: string }) => (
  <span className="flex items-center gap-1.5">
    <Swatch color={color} />
    {label}
  </span>
);

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="text-xs text-muted">Ver tabela</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead className="text-muted">
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={`px-2 py-1 ${i ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r[0]} className="border-t border-line/60">
                {r.map((c, i) => (
                  <td key={i} className={`px-2 py-1 ${i ? "text-right tabular-nums" : ""}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
