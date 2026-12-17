import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/badges";
import { FilterBar } from "@/components/filter-bar";
import { Hero } from "@/components/hero";
import { MovieCard, MovieGrid, SoonCard } from "@/components/movie-card";
import { FORMAT, kz, luandaDay, WEEKDAY } from "@/lib/format";
import { api } from "@/lib/server-api";
import type { Cinema, Format, Movie, MovieNow } from "@/lib/types";

export default function HomePage() {
  return (
    <>
      <h1 className="sr-only">Cinema: filmes em exibição e bilhetes</h1>
      <Suspense fallback={<Loading className="h-[60rem] rounded-none" />}>
        <Home />
      </Suspense>
    </>
  );
}

async function Home() {
  await connection();
  const now = new Date();
  const [movies, soon, cinemas, { offer }] = await Promise.all([
    api<MovieNow[]>("/movies", { status: "now" }),
    api<Movie[]>("/movies", { status: "soon" }),
    api<Cinema[]>("/cinemas"),
    api<{ offer: { weekday: number; format: Format; amount: number } | null }>("/offers/weekday"),
  ]);
  const featured = movies.filter((m) => m.featured).slice(0, 5);

  return (
    <>
      {featured.length > 0 && <Hero movies={featured} />}
      <div className="relative mx-auto max-w-6xl space-y-14 px-4">
        <div className={featured.length ? "-mt-14" : "mt-8"}>
          <FilterBar cinemas={cinemas} now={now} />
        </div>

        <section>
          <h2 className="mb-5 text-2xl">Em exibição</h2>
          {movies.length ? (
            <MovieGrid>
              {movies.map((m) => (
                <MovieCard key={m.id} movie={m} today={luandaDay(now)} />
              ))}
            </MovieGrid>
          ) : (
            <p className="text-muted">Ainda não há sessões publicadas para os próximos dias.</p>
          )}
        </section>

        {offer && (
          <section className="rounded-2xl bg-rainbow p-px">
            <div className="rounded-[calc(1rem-1px)] bg-card p-6 sm:p-8">
              <h2 className="text-xl sm:text-2xl">
                {WEEKDAY[offer.weekday]}: bilhetes {FORMAT[offer.format]} a {kz(offer.amount)}
              </h2>
              <p className="mt-1 text-muted">O preço já aparece reduzido nas sessões desse dia. Não precisas de código.</p>
            </div>
          </section>
        )}

        {soon.length > 0 && (
          <section>
            <div className="mb-5 flex items-baseline justify-between">
              <h2 className="text-2xl">Brevemente</h2>
              <Link href="/brevemente" className="text-sm text-zap hover:underline">
                Ver todos
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {soon.slice(0, 6).map((m) => (
                <SoonCard key={m.id} movie={m} />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
