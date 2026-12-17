import Image from "next/image";
import Link from "next/link";
import { dayMonth, duration, FORMAT, luandaDay, time } from "@/lib/format";
import type { Movie, MovieNow } from "@/lib/types";
import { AgeBadge, Rating } from "./badges";

export function Poster({ movie, sizes }: { movie: Pick<Movie, "title" | "posterUrl">; sizes: string }) {
  return (
    <div className="relative aspect-2/3 overflow-hidden rounded-2xl bg-card">
      <Image src={movie.posterUrl} alt="" fill unoptimized sizes={sizes} className="object-cover" />
      <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 to-transparent p-3 pt-12 font-display text-sm leading-tight font-bold uppercase sm:text-base">
        {movie.title}
      </div>
    </div>
  );
}

const lift =
  "block rounded-2xl transition duration-300 hover:-translate-y-1.5 hover:shadow-[0_12px_40px_-10px] hover:shadow-zap/60";

export function MovieCard({ movie, today }: { movie: MovieNow; today: string }) {
  return (
    <article>
      <Link href={`/filmes/${movie.slug}`} className={lift}>
        <Poster movie={movie} sizes="(min-width: 1024px) 270px, 50vw" />
        <span className="sr-only">: ver sessões</span>
      </Link>
      <p className="mt-3 text-sm text-muted">
        {movie.genres[0]} · {duration(movie.durationMin)}
      </p>
      <div className="mt-1.5 flex items-center gap-2">
        <AgeBadge rating={movie.ageRating} />
        <Rating value={movie.rating} />
      </div>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {movie.nextSessions.map((s) => (
          <li key={s.id}>
            <Link href={`/comprar/${s.id}`} className="chip px-2 text-xs" prefetch={false}>
              {luandaDay(new Date(s.startsAt)) !== today && `${dayMonth(s.startsAt)}, `}
              {time(s.startsAt)} {s.format !== "F2D" && FORMAT[s.format]}
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function SoonCard({ movie }: { movie: Movie }) {
  return (
    <Link href={`/filmes/${movie.slug}`} className={lift}>
      <Poster movie={movie} sizes="(min-width: 1024px) 270px, 45vw" />
      <p className="p-2 text-sm text-muted">Estreia a {dayMonth(movie.releaseDate)}</p>
    </Link>
  );
}

export const MovieGrid = ({ children }: { children: React.ReactNode }) => (
  <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">{children}</div>
);
