import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { FilterBar } from "@/components/filter-bar";
import { MovieCard, MovieGrid } from "@/components/movie-card";
import { luandaDay } from "@/lib/format";
import { one, type SearchParams } from "@/lib/search-params";
import { api } from "@/lib/server-api";
import type { Cinema, MovieNow } from "@/lib/types";

export const metadata: Metadata = { title: "Em exibição" };

export default function MoviesPage({ searchParams }: PageProps<"/filmes">) {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-10">
      <h1 className="mb-6 text-3xl">Em exibição</h1>
      <Suspense fallback={<Loading />}>
        <Results searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Results({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const now = new Date();
  const filter = { cinema: one(params.cinema), date: one(params.date), format: one(params.format) };
  const q = one(params.q);
  const [movies, cinemas] = await Promise.all([
    api<MovieNow[]>("/movies", { status: "now", q, ...filter }),
    api<Cinema[]>("/cinemas"),
  ]);
  const filtered = q || filter.cinema || filter.date || filter.format;

  return (
    <div className="space-y-8">
      <FilterBar key={JSON.stringify(filter)} cinemas={cinemas} now={now} selected={filter} />
      {filtered && (
        <p className="text-sm text-muted" role="status">
          {movies.length === 1 ? "1 filme encontrado" : `${movies.length} filmes encontrados`}
          {q && <> para “{q}”</>} ·{" "}
          <Link href="/filmes" className="text-zap hover:underline">
            Limpar filtros
          </Link>
        </p>
      )}
      <MovieGrid>
        {movies.map((m) => (
          <MovieCard key={m.id} movie={m} today={luandaDay(now)} />
        ))}
      </MovieGrid>
    </div>
  );
}
