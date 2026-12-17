import type { Format, TicketType } from "./types";

const TZ = "Africa/Luanda";
const intl = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-PT", { ...options, timeZone: TZ });

const timeFormat = intl({ hour: "2-digit", minute: "2-digit" });
const dateFormat = intl({ weekday: "short", day: "numeric", month: "short" });
const shortDate = intl({ day: "numeric", month: "short" });
const weekday = intl({ weekday: "short" });
const dayNumber = intl({ day: "numeric" });
const clean = (s: string) => s.replace(/\./g, "");

export const time = (iso: string) => timeFormat.format(new Date(iso));
export const date = (iso: string) => clean(dateFormat.format(new Date(iso)));
export const dayMonth = (iso: string) => clean(shortDate.format(new Date(iso)));
export const kz = (amount: number) => `${String(amount).replace(/\B(?=(\d{3})+$)/g, ".")} Kz`;
export const duration = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}min`;

/** "AAAA-MM-DD" em Luanda (UTC+1 todo o ano). */
export const luandaDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

/** Os próximos 7 dias, a começar hoje. */
export const nextDays = (now: Date) =>
  Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now.getTime() + i * 86_400_000);
    return {
      value: luandaDay(day),
      weekday: i === 0 ? "Hoje" : weekday.format(day).slice(0, 3),
      number: dayNumber.format(day),
    };
  });

export const FORMAT: Record<Format, string> = { F2D: "2D", F3D: "3D", VIP: "VIP" };
export const WEEKDAY = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
export const TICKET: Record<TicketType, { label: string; note: string }> = {
  NORMAL: { label: "Normal", note: "Adulto" },
  STUDENT: { label: "Estudante", note: "Apresentar cartão à entrada" },
  CHILD: { label: "Criança", note: "Até 12 anos" },
  SENIOR: { label: "Sénior", note: "A partir de 65 anos" },
};
