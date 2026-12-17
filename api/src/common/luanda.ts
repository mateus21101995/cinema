// Luanda é UTC+1 todo o ano, sem hora de Verão.
const OFFSET_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

/** "AAAA-MM-DD" do dia em Luanda. */
export const luandaDay = (date: Date) =>
  new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 10);

/** 0 = domingo … 6 = sábado, em Luanda. */
export const luandaWeekday = (date: Date) =>
  new Date(date.getTime() + OFFSET_MS).getUTCDay();

/** Instante UTC de uma hora local de Luanda. */
export const fromLuanda = (day: string, time = '00:00') =>
  new Date(`${day}T${time}:00+01:00`);

export const luandaDayRange = (day: string) => {
  const start = fromLuanda(day);
  return { gte: start, lt: new Date(start.getTime() + DAY_MS) };
};

export const formatLuanda = (date: Date) =>
  new Intl.DateTimeFormat('pt-PT', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Luanda',
  }).format(date);
