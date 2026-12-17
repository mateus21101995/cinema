import Image from "next/image";
import { date, FORMAT, time } from "@/lib/format";
import type { SeatMap } from "@/lib/types";
import { AgeBadge } from "../badges";

/** Coluna lateral com o filme e a sessão; o conteúdo específico do passo vem em children. */
export function Summary({ session, children }: { session: SeatMap["session"]; children: React.ReactNode }) {
  const { movie } = session;
  return (
    <aside className="panel h-fit p-5 lg:sticky lg:top-4">
      <div className="flex gap-4">
        <Image src={movie.posterUrl} alt="" width={64} height={96} unoptimized className="h-24 w-16 rounded-lg object-cover" />
        <div>
          <AgeBadge rating={movie.ageRating} />
          <h1 className="mt-1 text-lg leading-tight">{movie.title}</h1>
          <p className="text-sm text-muted">
            {FORMAT[session.format]} · {movie.language}
          </p>
        </div>
      </div>
      <dl className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
        <Row label="Cinema" value={session.cinema.name} />
        <Row label="Sala" value={session.room} />
        <Row label="Data e hora" value={`${date(session.startsAt)} · ${time(session.startsAt)}`} />
      </dl>
      {children}
    </aside>
  );
}

export const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-4">
    <dt className="text-muted">{label}</dt>
    <dd className="text-right font-semibold">{value}</dd>
  </div>
);

export const Notice = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="mb-4 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-warn">
    {children}
  </p>
);
