import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { AgeBadge, Loading, Rating } from "@/components/badges";
import { Poster } from "@/components/movie-card";
import { SessionList } from "@/components/session-list";
import { dayMonth, duration, luandaDay, nextDays } from "@/lib/format";
import { one, type SearchParams } from "@/lib/search-params";
import { api } from "@/lib/server-api";
import type { Movie, Session } from "@/lib/types";

const getMovie = (slug: string) => api<Movie>(`/movies/${encodeURIComponent(slug)}`);

export async function generateMetadata({ params }: PageProps<"/filmes/[slug]">): Promise<Metadata> {
  const movie = await getMovie((await params).slug);
  return { title: movie.title, description: movie.synopsis };
}

export default function MoviePage({ params, searchParams }: PageProps<"/filmes/[slug]">) {
  return (
    <Suspense fallback={<Loading className="h-[40rem] rounded-none" />}>
      <MovieDetails params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function MovieDetails({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: SearchParams }) {
  const { slug } = await params;
  const movie = await getMovie(slug);
  const now = new Date();
  const days = nextDays(now);
  const wanted = one((await searchParams).data);
  const day = days.find((d) => d.value === wanted)?.value ?? luandaDay(now);
  const released = new Date(movie.releaseDate) <= now;

  return (
    <>
      <section className="relative overflow-hidden">
        <Image
          src={movie.backdropUrl ?? movie.posterUrl}
          alt=""
          fill
          unoptimized
          sizes="100vw"
          className="object-cover opacity-60"
        />
        <div className="absolute inset-0 bg-linear-to-t from-ink via-ink/60 to-ink/20" />
        <div className="relative mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-end">
          <div className="w-40 shrink-0 sm:w-56">
            <Poster movie={movie} sizes="224px" />
          </div>
          <div>
            <p className="flex items-center gap-3">
              <AgeBadge rating={movie.ageRating} />
              <Rating value={movie.rating} />
            </p>
            <h1 className="mt-2 text-3xl uppercase sm:text-5xl">{movie.title}</h1>
            <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <Fact label="Duração" value={duration(movie.durationMin)} />
              <Fact label="Género" value={movie.genres.join(", ")} />
              <Fact label="Idioma" value={movie.language} />
              <Fact label="Estreia" value={dayMonth(movie.releaseDate)} />
              {movie.cast.length > 0 && <Fact label="Elenco" value={movie.cast.join(", ")} />}
            </dl>
            <p className="mt-4 max-w-2xl text-slate-200">{movie.synopsis}</p>
            {movie.trailerUrl && (
              <a href={movie.trailerUrl} target="_blank" rel="noreferrer" className="btn mt-4">
                Ver trailer
              </a>
            )}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pt-8">
        {released ? (
          <>
            <h2 className="text-2xl">Escolhe a tua sessão</h2>
            <nav aria-label="Dia da sessão" className="my-5 flex gap-2 overflow-x-auto p-0.5">
              {days.map((d) => (
                <Link
                  key={d.value}
                  href={`/filmes/${slug}?data=${d.value}`}
                  scroll={false}
                  aria-current={d.value === day ? "date" : undefined}
                  className={`flex w-14 shrink-0 flex-col items-center rounded-xl border py-1.5 text-xs transition ${
                    d.value === day ? "border-zap bg-zap text-ink" : "border-line text-muted hover:border-zap"
                  }`}
                >
                  {d.weekday}
                  <strong className="text-lg">{d.number}</strong>
                </Link>
              ))}
            </nav>
            <Suspense key={day} fallback={<Loading className="h-60" />}>
              <Sessions slug={slug} day={day} />
            </Suspense>
          </>
        ) : (
          <p className="panel p-6 text-lg">Estreia a {dayMonth(movie.releaseDate)}. As sessões ainda não estão à venda.</p>
        )}
      </section>
    </>
  );
}

async function Sessions({ slug, day }: { slug: string; day: string }) {
  return <SessionList sessions={await api<Session[]>("/sessions", { movie: slug, date: day })} />;
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs text-slate-300">{label}</dt>
    <dd className="font-semibold">{value}</dd>
  </div>
);
