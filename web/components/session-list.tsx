import Link from "next/link";
import { FORMAT, kz, time } from "@/lib/format";
import type { Session } from "@/lib/types";

function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

export function SessionList({ sessions }: { sessions: Session[] }) {
  if (!sessions.length) {
    return <p className="panel p-6 text-muted">Não há mais sessões neste dia. Escolhe outro dia.</p>;
  }
  return (
    <div className="space-y-4">
      {groupBy(sessions, (s) => s.cinema.name)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, list]) => (
          <section key={name} className="panel p-5">
            <h3 className="text-base">{name}</h3>
            <p className="text-sm text-muted">{list[0].cinema.address}</p>
            {groupBy(list, (s) => s.format).map(([format, items]) => {
              const prices = items.flatMap((s) => s.priceFrom ?? []);
              return (
                <div key={format} className="mt-4 flex flex-wrap items-start gap-4 border-t border-line pt-4">
                  <div className="w-28 text-sm">
                    <span className={`rounded px-2 py-0.5 font-bold ${format === "VIP" ? "bg-vip" : "bg-white/10"}`}>
                      {FORMAT[items[0].format]}
                    </span>
                    {prices.length > 0 && <p className="mt-1.5 text-xs text-muted">desde {kz(Math.min(...prices))}</p>}
                  </div>
                  <ul className="flex flex-1 flex-wrap gap-2">
                    {items.map((s) => (
                      <li key={s.id}>
                        <SessionTime session={s} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        ))}
    </div>
  );
}

function SessionTime({ session: s }: { session: Session }) {
  const box = "flex min-h-12 min-w-20 flex-col items-center justify-center rounded-xl border px-3 text-center";
  if (s.availability === "SOLD_OUT") {
    return (
      <span className={`${box} border-line text-muted`}>
        <s className="font-bold">{time(s.startsAt)}</s>
        <span className="text-[0.7rem]">Esgotada</span>
      </span>
    );
  }
  const almost = s.availability === "ALMOST_FULL";
  return (
    <Link
      href={`/comprar/${s.id}`}
      prefetch={false}
      className={`${box} transition hover:bg-zap hover:text-ink ${almost ? "border-warn text-warn" : "border-line"}`}
    >
      <span className="font-bold">{time(s.startsAt)}</span>
      <span className="text-[0.7rem] opacity-80">{almost ? "Quase esgotada" : s.room}</span>
    </Link>
  );
}
