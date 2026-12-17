interface RuleSeat {
  id: string;
  row: string;
  number: number;
  x: number;
}

/**
 * RN-14: lugares livres que a escolha deixaria isolados entre dois ocupados.
 * Só olha para vizinhos directos (x±1), por isso um corredor não conta como ocupado.
 * Devolve apenas os isolados causados por esta escolha, não os que já existiam.
 */
export function findSingleGaps<T extends RuleSeat>(
  seats: T[],
  taken: ReadonlySet<string>,
  selected: ReadonlySet<string>,
): T[] {
  const at = new Map(seats.map((s) => [`${s.row}:${s.x}`, s]));
  const occupied = (s: T) => taken.has(s.id) || selected.has(s.id);

  return seats.filter((seat) => {
    if (occupied(seat)) return false;
    const left = at.get(`${seat.row}:${seat.x - 1}`);
    const right = at.get(`${seat.row}:${seat.x + 1}`);
    if (!left || !right || !occupied(left) || !occupied(right)) return false;
    return selected.has(left.id) || selected.has(right.id);
  });
}
