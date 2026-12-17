import type { SeatKind } from '@prisma/client';

/**
 * Mapa de lugares de uma sala (cap. 3.5). A grelha usa x (coluna) e y (linha de ecrã);
 * um salto em x entre dois lugares é um corredor. Funções puras, testadas em layout.spec.ts.
 */
export interface SeatInput {
  id?: string;
  row: string;
  number: number;
  x: number;
  y: number;
  kind: SeatKind;
}

export interface SeatRow extends SeatInput {
  id: string;
}

export const GRID = { maxX: 60, maxY: 40, maxSeats: 1200 };
const KINDS: SeatKind[] = ['STANDARD', 'VIP', 'ACCESSIBLE', 'BLOCKED'];

export interface LayoutProblem {
  code: 'INVALID_SEAT' | 'DUPLICATE_LABEL' | 'DUPLICATE_POSITION' | 'UNKNOWN_SEAT' | 'SEAT_SOLD' | 'SEAT_HAS_HISTORY' | 'TOO_MANY_SEATS';
  seat: string;
  message: string;
}

export const label = (s: Pick<SeatInput, 'row' | 'number'>) => `${s.row}${s.number}`;

/** Valida a forma do mapa: etiquetas e posições únicas e dentro da grelha. */
export function validateLayout(seats: SeatInput[]): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  if (seats.length > GRID.maxSeats) {
    problems.push({ code: 'TOO_MANY_SEATS', seat: '', message: `Uma sala pode ter no máximo ${GRID.maxSeats} lugares.` });
  }
  const labels = new Set<string>();
  const positions = new Set<string>();
  for (const s of seats) {
    const name = label(s);
    if (
      !/^[A-Z]{1,2}$/.test(s.row) ||
      !Number.isInteger(s.number) || s.number < 1 || s.number > 99 ||
      !Number.isInteger(s.x) || s.x < 0 || s.x >= GRID.maxX ||
      !Number.isInteger(s.y) || s.y < 0 || s.y >= GRID.maxY ||
      !KINDS.includes(s.kind)
    ) {
      problems.push({ code: 'INVALID_SEAT', seat: name, message: `O lugar ${name} tem dados inválidos (fila A-Z, número 1-99, dentro da grelha).` });
      continue;
    }
    if (labels.has(name)) problems.push({ code: 'DUPLICATE_LABEL', seat: name, message: `Há dois lugares ${name}.` });
    labels.add(name);
    const pos = `${s.x},${s.y}`;
    if (positions.has(pos)) problems.push({ code: 'DUPLICATE_POSITION', seat: name, message: `O lugar ${name} está por cima de outro.` });
    positions.add(pos);
  }
  return problems;
}

export interface LayoutDiff {
  create: SeatInput[];
  update: SeatRow[];
  remove: SeatRow[];
  problems: LayoutProblem[];
}

const same = (a: SeatInput, b: SeatInput) =>
  a.row === b.row && a.number === b.number && a.x === b.x && a.y === b.y && a.kind === b.kind;

/**
 * Compara o mapa novo com o actual.
 * - `sold`: lugares com bilhetes vendidos em sessões futuras: não podem mudar nem sair.
 * - `history`: lugares com pedidos antigos: podem mudar, mas não ser apagados (o histórico aponta para eles).
 */
export function diffLayout(current: SeatRow[], next: SeatInput[], sold: Set<string>, history: Set<string>): LayoutDiff {
  const byId = new Map(current.map((s) => [s.id, s]));
  const kept = new Set<string>();
  const diff: LayoutDiff = { create: [], update: [], remove: [], problems: validateLayout(next) };

  for (const s of next) {
    if (!s.id) {
      diff.create.push({ row: s.row, number: s.number, x: s.x, y: s.y, kind: s.kind });
      continue;
    }
    const old = byId.get(s.id);
    if (!old) {
      diff.problems.push({ code: 'UNKNOWN_SEAT', seat: label(s), message: `O lugar ${label(s)} não pertence a esta sala.` });
      continue;
    }
    kept.add(s.id);
    if (same(old, s)) continue;
    if (sold.has(s.id)) {
      diff.problems.push({
        code: 'SEAT_SOLD',
        seat: label(old),
        message: `O lugar ${label(old)} tem bilhetes vendidos para sessões futuras e não pode ser alterado.`,
      });
      continue;
    }
    diff.update.push({ ...s, id: s.id });
  }
  for (const old of current) {
    if (kept.has(old.id)) continue;
    if (sold.has(old.id)) {
      diff.problems.push({
        code: 'SEAT_SOLD',
        seat: label(old),
        message: `O lugar ${label(old)} tem bilhetes vendidos para sessões futuras e não pode ser retirado.`,
      });
    } else if (history.has(old.id)) {
      diff.problems.push({
        code: 'SEAT_HAS_HISTORY',
        seat: label(old),
        message: `O lugar ${label(old)} já foi vendido no passado e não pode ser apagado. Marca-o como bloqueado.`,
      });
    } else {
      diff.remove.push(old);
    }
  }
  return diff;
}

/** Grelha inicial: `rows` filas com `perRow` lugares, com corredores nas colunas indicadas (depois do lugar n). */
export function generateGrid(rows: number, perRow: number, aisleAfter: number[] = []): SeatInput[] {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return Array.from({ length: rows }, (_, y) =>
    Array.from({ length: perRow }, (_, i) => {
      const number = i + 1;
      const gaps = aisleAfter.filter((a) => a < number).length;
      return { row: letters[y] ?? `A${letters[y - 26]}`, number, x: i + gaps, y, kind: 'STANDARD' as SeatKind };
    }),
  ).flat();
}
