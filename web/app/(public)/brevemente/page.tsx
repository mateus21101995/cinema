import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { MovieGrid, SoonCard } from "@/components/movie-card";
import { api } from "@/lib/server-api";
import type { Movie } from "@/lib/types";

export const metadata: Metadata = { title: "Brevemente" };

export default function SoonPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-10">
      <h1 className="mb-6 text-3xl">Brevemente</h1>
      <Suspense fallback={<Loading />}>
        <SoonList />
      </Suspense>
    </div>
  );
}

async function SoonList() {
  await connection();
  const movies = await api<Movie[]>("/movies", { status: "soon" });
  if (!movies.length) return <p className="text-muted">Ainda não há estreias anunciadas.</p>;
  return (
    <MovieGrid>
      {movies.map((m) => (
        <SoonCard key={m.id} movie={m} />
      ))}
    </MovieGrid>
  );
}
