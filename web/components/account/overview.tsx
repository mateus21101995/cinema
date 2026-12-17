"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { saveTickets } from "@/lib/account/device";
import type { MyOrder, Profile } from "@/lib/account/types";
import { useAuth } from "@/lib/auth";
import { messageOf } from "@/lib/client-api";
import { date, kz, time } from "@/lib/format";
import { Loading } from "../badges";

/** Resumo da conta: próxima sessão, pontos e crédito. */
export function Overview() {
  const { api } = useAuth();
  const [data, setData] = useState<{ profile: Profile; upcoming: MyOrder[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<Profile>("/me"), api<MyOrder[]>("/me/orders?scope=upcoming")])
      .then(([profile, upcoming]) => {
        setData({ profile, upcoming });
        saveTickets(upcoming);
      })
      .catch((e) => setError(messageOf(e)));
  }, [api]);

  if (error) return <p className="panel p-6 text-muted">{error}</p>;
  if (!data) return <Loading />;
  const next = data.upcoming.find((o) => o.status === "ISSUED" || o.status === "PAID");

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <section className="panel p-5 md:col-span-3">
        <h2 className="text-sm text-muted uppercase">Próxima sessão</h2>
        {next ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-2xl font-semibold">{next.movie.title}</p>
              <p className="text-muted">
                {date(next.session.startsAt)}, {time(next.session.startsAt)} · {next.session.cinema} · {next.session.room} · Lugares{" "}
                {next.items.map((i) => i.seat).join(", ")}
              </p>
            </div>
            <Link href="/conta/bilhetes" className="btn btn-primary">
              Mostrar o bilhete
            </Link>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted">Não tens bilhetes para as próximas sessões.</p>
            <Link href="/filmes" className="btn btn-primary">
              Ver filmes
            </Link>
          </div>
        )}
      </section>
      <Card title="Pontos Cinema Fã" value={`${data.profile.points.toLocaleString("pt-PT")} pontos`} href="/conta/pontos" link="Ver cartão Cinema Fã" />
      <Card title="Crédito na conta" value={kz(data.profile.credit)} href="/conta/bilhetes" link="Usa-o na próxima compra" />
      <Card title="Bilhetes" value={`${data.upcoming.length} ${data.upcoming.length === 1 ? "pedido" : "pedidos"} por ver`} href="/conta/bilhetes" link="Os meus bilhetes" />
    </div>
  );
}

const Card = ({ title, value, href, link }: { title: string; value: string; href: string; link: string }) => (
  <section className="panel p-5">
    <h2 className="text-sm text-muted uppercase">{title}</h2>
    <p className="mt-2 text-2xl font-semibold">{value}</p>
    <Link href={href} className="mt-3 inline-block text-sm font-semibold text-zap underline">
      {link}
    </Link>
  </section>
);
