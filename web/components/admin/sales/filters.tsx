"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { call } from "@/lib/client-api";

interface CinemaOption {
  id: string;
  name: string;
}

let cache: Promise<CinemaOption[]> | null = null;
/** Lista de cinemas (pública), pedida uma vez. */
export function useCinemas() {
  const [list, setList] = useState<CinemaOption[]>([]);
  useEffect(() => {
    cache ??= call<CinemaOption[]>("/cinemas").catch(() => {
      cache = null;
      return [];
    });
    void cache.then(setList);
  }, []);
  return list;
}

/** Escolha de cinema: só o administrador vê (os outros perfis estão presos ao seu cinema). */
export function CinemaSelect({ value, onChange, allLabel = "Todos os cinemas" }: { value: string; onChange: (id: string) => void; allLabel?: string }) {
  const { user } = useAuth();
  const cinemas = useCinemas();
  if (user?.role !== "ADMIN") return null;
  return (
    <label className="text-sm text-muted">
      <span className="sr-only">Cinema</span>
      <select className="field min-h-10 w-auto py-1" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {cinemas.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Período de / até (dias de Luanda). */
export function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted">
      <label className="flex items-center gap-1.5">
        De
        <input type="date" className="field min-h-10 w-auto py-1" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} />
      </label>
      <label className="flex items-center gap-1.5">
        até
        <input type="date" className="field min-h-10 w-auto py-1" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} />
      </label>
    </div>
  );
}
