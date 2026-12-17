"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { duration } from "@/lib/format";
import type { Movie } from "@/lib/types";
import { AgeBadge } from "./badges";

const INTERVAL_MS = 6000;

/** Destaques: avançam sozinhos, param com o rato ou o foco em cima e com "reduzir movimento". */
export function Hero({ movies }: { movies: Movie[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || movies.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % movies.length), INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [index, paused, movies.length]);

  const movie = movies[index];
  return (
    <section
      aria-label="Filmes em destaque"
      className="relative overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {movies.map((m, i) => (
        <Image
          key={m.id}
          src={m.backdropUrl ?? m.posterUrl}
          alt=""
          fill
          unoptimized
          sizes="100vw"
          preload={i === 0}
          className={`object-cover transition-opacity duration-1000 ${i === index ? "opacity-100" : "opacity-0"}`}
        />
      ))}
      <div className="absolute inset-0 bg-linear-to-t from-ink via-ink/30 to-transparent" />
      <div className="absolute inset-0 bg-linear-to-r from-ink/90 via-ink/40 to-transparent" />
      <div className="relative mx-auto flex min-h-[28rem] max-w-6xl flex-col justify-center px-4 pt-12 pb-24 sm:min-h-[32rem]">
        <div key={movie.id} className="max-w-xl animate-rise">
          <p className="flex items-center gap-2 text-sm text-slate-200">
            <AgeBadge rating={movie.ageRating} /> {movie.genres.join(" · ")} · {duration(movie.durationMin)}
          </p>
          <h2 className="mt-3 text-4xl leading-none uppercase sm:text-6xl">{movie.title}</h2>
          <p className="mt-4 line-clamp-4 text-slate-200">{movie.synopsis}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href={`/filmes/${movie.slug}`} className="btn btn-primary">
              Comprar bilhete
            </Link>
            {movie.trailerUrl && (
              <a href={movie.trailerUrl} target="_blank" rel="noreferrer" className="btn">
                Ver trailer
              </a>
            )}
          </div>
        </div>
        <div className="mt-8 flex gap-1">
          {movies.map((m, i) => (
            <button
              key={m.id}
              onClick={() => setIndex(i)}
              aria-label={`Destaque ${i + 1}: ${m.title}`}
              aria-current={i === index}
              className="group py-3"
            >
              <span
                className={`block h-1.5 rounded-full transition-all ${i === index ? "w-8 bg-zap" : "w-4 bg-white/40 group-hover:bg-white/70"}`}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
