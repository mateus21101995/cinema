import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { FORMAT } from "@/lib/format";
import { api } from "@/lib/server-api";
import type { Cinema } from "@/lib/types";

export const metadata: Metadata = { title: "Cinemas" };

export default function CinemasPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-10">
      <h1 className="mb-6 text-3xl">Cinemas</h1>
      <Suspense fallback={<Loading />}>
        <CinemaList />
      </Suspense>
    </div>
  );
}

async function CinemaList() {
  await connection();
  const cinemas = await api<Cinema[]>("/cinemas");
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {cinemas.map((c) => (
        <section key={c.id} className="panel flex flex-col p-6">
          <h2 className="text-xl">{c.name}</h2>
          <p className="text-muted">
            {c.address}, {c.city}
          </p>
          <ul className="my-4 space-y-1.5 text-sm">
            {c.rooms.map((r) => (
              <li key={r.id} className="flex justify-between gap-4">
                <span>
                  {r.name} <span className="text-muted">· {r.formats.map((f) => FORMAT[f]).join(", ")}</span>
                </span>
                <span className="text-muted">{r._count.seats} lugares</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-wrap gap-3">
            <Link href={`/filmes?cinema=${c.id}`} className="btn btn-primary">
              Ver programação
            </Link>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.name} ${c.address} ${c.city}`)}`}
              target="_blank"
              rel="noreferrer"
              className="btn"
            >
              Ver no mapa
            </a>
          </div>
        </section>
      ))}
    </div>
  );
}
