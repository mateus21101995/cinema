import { FORMAT, nextDays } from "@/lib/format";
import type { Cinema } from "@/lib/types";

interface Props {
  cinemas: Cinema[];
  now: Date;
  selected?: { cinema?: string; date?: string; format?: string };
}

/** Formulário GET: funciona sem JavaScript e o resultado pode ser partilhado pelo endereço. */
export function FilterBar({ cinemas, now, selected = {} }: Props) {
  return (
    <form action="/filmes" className="panel flex flex-wrap items-end gap-4 p-4">
      <label className="min-w-44 flex-1 text-xs text-muted">
        Cinema
        <select name="cinema" defaultValue={selected.cinema ?? ""} className="field mt-1 text-sm">
          <option value="">Todos</option>
          {cinemas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="max-w-full min-w-0">
        <legend className="text-xs text-muted">Dia</legend>
        <div className="mt-1 flex gap-1.5 overflow-x-auto p-0.5">
          {nextDays(now).map((day) => (
            <label key={day.value} className="cursor-pointer">
              <input
                type="radio"
                name="date"
                value={day.value}
                defaultChecked={day.value === selected.date}
                className="peer sr-only"
              />
              <span className="flex w-12 flex-col items-center rounded-xl border border-line py-1 text-xs transition peer-checked:border-zap peer-checked:bg-zap peer-checked:text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-zap hover:border-zap">
                {day.weekday}
                <strong className="text-base">{day.number}</strong>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="w-28 text-xs text-muted">
        Formato
        <select name="format" defaultValue={selected.format ?? ""} className="field mt-1 text-sm">
          <option value="">Todos</option>
          {Object.entries(FORMAT).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button className="btn btn-primary">Ver sessões</button>
    </form>
  );
}
