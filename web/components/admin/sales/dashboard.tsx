"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { io } from "socket.io-client";
import { Loading } from "@/components/badges";
import { useAuth } from "@/lib/auth";
import { FORMAT, time } from "@/lib/format";
import { HBars, OccupancyBar, RevenueByDay, SplitBar } from "./charts";
import { CinemaSelect, PeriodPicker } from "./filters";
import type { Dashboard as Data } from "./types";
import { CHANNEL, daysAgo, ErrorNote, isoDay, kz, num, PageTitle, query, useApiData } from "./ui";

/** Liga-se ao canal admin:{cinemaId} (cap. 9.5) e chama `onSale` a cada venda. */
function useSales(cinemaId: string, onSale: (sale: { code: string; total: number; channel: "ONLINE" | "BOX_OFFICE" }) => void) {
  const { token, api } = useAuth();
  const handle = useEffectEvent(onSale);
  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    const join = async () => {
      await api("/auth/me").catch(() => undefined); // garante um token válido
      socket.emit("cinema.join", { scope: "admin", token: token(), cinemaId: cinemaId || undefined });
    };
    socket.on("connect", () => void join());
    socket.on("sale.created", (data) => handle(data));
    return () => {
      socket.close();
    };
  }, [api, cinemaId, token]);
}

export function Dashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const [cinemaId, setCinemaId] = useState("");
  const [range, setRange] = useState({ from: daysAgo(6), to: isoDay(new Date()) });
  const [live, setLive] = useState<string | null>(null);
  const boxOfficeOnly = user?.role === "BOX_OFFICE";
  const { data, error, reload } = useApiData<Data>(boxOfficeOnly ? null : `/admin/dashboard${query({ cinemaId, ...range })}`);

  useEffect(() => {
    if (boxOfficeOnly) router.replace("/admin/bilheteira");
  }, [boxOfficeOnly, router]);

  useSales(cinemaId, (sale) => {
    setLive(`Nova venda ${sale.code}: ${kz(sale.total)} (${CHANNEL[sale.channel]})`);
    reload();
  });

  if (boxOfficeOnly) return <Loading className="h-64" />;

  return (
    <div>
      <PageTitle title="Painel" lead="Receita, bilhetes e ocupação. Actualiza sozinho a cada venda.">
        <CinemaSelect value={cinemaId} onChange={setCinemaId} />
        <PeriodPicker from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      </PageTitle>
      <p aria-live="polite" className="mb-4 min-h-5 text-sm text-ok">
        {live && (
          <>
            <span aria-hidden>● </span>
            {live}
          </>
        )}
      </p>
      <ErrorNote>{error}</ErrorNote>
      {!data ? (
        <Loading className="h-96" />
      ) : (
        <div className="space-y-6">
          <section aria-label="Indicadores" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Receita" value={kz(data.totals.revenue)} />
            <Stat label="Bilhetes vendidos" value={num(data.totals.tickets)} note={`${num(data.totals.orders)} pedidos`} />
            <Stat label="Ocupação" value={`${String(data.totals.occupancy).replace(".", ",")}%`} note={`${num(data.totals.sessions)} sessões`} />
            <Stat
              label="Reembolsos por aprovar"
              value={num(data.totals.pendingRefunds)}
              note={data.totals.pendingRefunds ? <Link href="/admin/reembolsos" className="text-zap underline">Ver fila</Link> : "Nada pendente"}
              warn={data.totals.pendingRefunds > 0}
            />
          </section>

          <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
            <section className="panel p-5">
              <h2 className="mb-3 text-base">Receita por dia</h2>
              <RevenueByDay series={data.series} />
            </section>
            <section className="panel p-5">
              <h2 className="mb-4 text-base">Online e bilheteira</h2>
              <SplitBar online={data.byChannel[0].revenue} boxOffice={data.byChannel[1].revenue} />
              <ul className="mt-4 space-y-1 text-sm text-muted">
                {data.byChannel.map((c) => (
                  <li key={c.channel}>
                    {c.label}: {num(c.tickets)} bilhetes em {num(c.orders)} pedidos
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="panel p-5">
              <h2 className="mb-4 text-base">Filmes mais vistos</h2>
              <HBars label="Filmes por bilhetes vendidos" items={data.topMovies.map((m) => ({ label: m.title, value: m.tickets, note: kz(m.revenue) }))} format={(n) => `${num(n)} bilhetes`} />
            </section>
            <section className="panel p-5">
              <h2 className="mb-4 text-base">Pagamentos por método</h2>
              <HBars label="Pagamentos por método" items={data.byMethod.map((m) => ({ label: m.label, value: m.amount, note: `${num(m.count)} pagamentos` }))} format={kz} />
            </section>
          </div>

          <section className="panel p-5">
            <h2 className="mb-3 text-base">Sessões de hoje</h2>
            {data.today.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead className="text-xs text-muted uppercase">
                    <tr>
                      <th className="px-2 py-2">Hora</th>
                      <th className="px-2 py-2">Filme</th>
                      <th className="px-2 py-2">Sala</th>
                      <th className="px-2 py-2">Ocupação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {data.today.map((s) => (
                      <tr key={s.id} className={s.status === "CANCELLED" ? "text-muted line-through" : ""}>
                        <td className="px-2 py-2 font-semibold tabular-nums">{time(s.startsAt)}</td>
                        <td className="px-2 py-2">
                          {s.movie} <span className="text-xs text-muted">{FORMAT[s.format]}</span>
                        </td>
                        <td className="px-2 py-2 text-muted">
                          {s.room}
                          {!cinemaId && user?.role === "ADMIN" ? ` · ${s.cinema}` : ""}
                        </td>
                        <td className="px-2 py-2">
                          <OccupancyBar sold={s.sold} capacity={s.capacity} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted">Não há sessões hoje.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note?: React.ReactNode; warn?: boolean }) {
  return (
    <div className={`panel p-4 ${warn ? "border-warn/60" : ""}`}>
      <p className="text-xs text-muted uppercase">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}
