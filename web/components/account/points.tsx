"use client";

import { useEffect, useState } from "react";
import type { PointsSummary } from "@/lib/account/types";
import { useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { date, kz } from "@/lib/format";
import { Loading } from "../badges";

const REASON: Record<string, string> = {
  EARN: "Ganhos na sessão",
  REDEEM: "Usados como desconto",
  EARN_REVERSED: "Retirados (pedido cancelado)",
  REDEEM_RETURNED: "Devolvidos (pedido cancelado ou não pago)",
  EXPIRED: "Expiraram",
};

const LEVELS = [
  { name: "Fã", from: 0 },
  { name: "Prata", from: 500 },
  { name: "Ouro", from: 1500 },
];

/** Cartão Cinema Fã (RN-70 a RN-72): pontos, nível, histórico e o que expira em breve. */
export function Points() {
  const { api } = useAuth();
  const [data, setData] = useState<PointsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<PointsSummary>("/me/points")
      .then(setData)
      .catch((e) => setError(messageOf(e)));
  }, [api]);

  if (error) return <p className="panel p-6 text-muted">{error}</p>;
  if (!data) return <Loading />;

  const level = LEVELS.find((l) => l.name === data.level) ?? LEVELS[0];
  const next = data.nextLevel ? LEVELS.find((l) => l.name === data.nextLevel?.name) : null;
  const progress = next ? Math.min(100, Math.round(((data.earnedLast12Months - level.from) / (next.from - level.from)) * 100)) : 100;

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-line bg-linear-to-br from-deep/60 via-card to-vip/40 p-6 sm:p-8">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-rainbow" />
        <p className="text-sm font-semibold tracking-widest text-sky-200 uppercase">Cartão Cinema Fã · nível {data.level}</p>
        <p className="mt-3 font-display text-5xl font-bold">
          {data.points.toLocaleString("pt-PT")} <span className="text-2xl font-semibold text-slate-300">pontos</span>
        </p>
        <p className="mt-1 text-slate-300">Valem {kz(data.valueKz)} de desconto na próxima compra.</p>
        <div className="mt-6">
          <div className="flex justify-between text-xs text-slate-300">
            <span>{data.earnedLast12Months} pontos ganhos nos últimos 12 meses</span>
            <span>{data.nextLevel ? `Faltam ${data.nextLevel.pointsMissing} para ${data.nextLevel.name}` : "Nível máximo"}</span>
          </div>
          <div
            role="progressbar"
            aria-label="Progresso para o próximo nível"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"
          >
            <div className="h-full rounded-full bg-rainbow" style={{ width: `${progress}%` }} />
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        <Tile label="A expirar nos próximos 30 dias" value={`${data.expiringIn30Days} pontos`} warn={data.expiringIn30Days > 0} />
        <Tile label="Crédito na conta" value={kz(data.credit)} />
        <Tile label="Como funciona" value={`${data.rules.block} pontos = ${kz(data.rules.blockValue)}`} />
      </div>

      <section className="panel p-5">
        <h2 className="text-lg">Regras</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-300">
          <li>Ganhas 1 ponto por cada {kz(data.rules.perKz)} pagos (sem a taxa de serviço), quando o bilhete é validado à entrada.</li>
          <li>
            Usas os pontos no pagamento, em blocos de {data.rules.block} ({kz(data.rules.blockValue)}). Combinam com códigos promocionais.
          </li>
          <li>Os pontos expiram {data.rules.validityMonths} meses depois de ganhos.</li>
          <li>Se cancelares um pedido, os pontos ganhos com ele são retirados e os usados são devolvidos.</li>
        </ul>
      </section>

      <section className="panel p-5">
        <h2 className="text-lg">Histórico</h2>
        {data.history.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Ainda não tens movimentos. Os pontos aparecem depois de entrares na sala.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <caption className="sr-only">Movimentos de pontos</caption>
            <thead className="text-left text-xs text-muted uppercase">
              <tr>
                <th className="py-2 font-medium">Data</th>
                <th className="py-2 font-medium">Movimento</th>
                <th className="py-2 text-right font-medium">Pontos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.history.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 whitespace-nowrap text-muted">{date(h.createdAt)}</td>
                  <td className="py-2">
                    {REASON[h.reason] ?? h.reason}
                    {h.orderCode && <span className="text-muted"> · {h.orderCode}</span>}
                    {h.reason === "EARN" && h.expiresAt && <span className="block text-xs text-muted">Expiram a {date(h.expiresAt)}</span>}
                  </td>
                  <td className={`py-2 text-right font-semibold tabular-nums ${h.delta > 0 ? "text-ok" : "text-red-300"}`}>
                    {h.delta > 0 ? `+${h.delta}` : h.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

const Tile = ({ label, value, warn }: { label: string; value: string; warn?: boolean }) => (
  <div className="panel p-4">
    <p className="text-xs text-muted">{label}</p>
    <p className={`mt-1 text-lg font-semibold ${warn ? "text-warn" : ""}`}>{value}</p>
  </div>
);
