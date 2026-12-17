import { findSingleGaps } from './seat-rules.js';

// Fila G: 1 2 3 4 | corredor | 5 6 7 8
const seats = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
  id: `G${n}`,
  row: 'G',
  number: n,
  x: n <= 4 ? n : n + 1,
}));
const gaps = (taken: string[], selected: string[]) =>
  findSingleGaps(seats, new Set(taken), new Set(selected)).map((s) => s.id);

describe('RN-14: lugar isolado', () => {
  it('detecta um lugar livre entre dois ocupados', () => {
    expect(gaps(['G1'], ['G3'])).toEqual(['G2']);
    expect(gaps([], ['G1', 'G3'])).toEqual(['G2']);
  });

  it('aceita lugares seguidos e dois lugares livres', () => {
    expect(gaps(['G1'], ['G2', 'G3'])).toEqual([]);
    expect(gaps(['G1'], ['G4'])).toEqual([]);
  });

  it('não conta o corredor nem a ponta da fila como ocupado', () => {
    expect(gaps([], ['G3'])).toEqual([]); // G4 fica junto ao corredor
    expect(gaps([], ['G2'])).toEqual([]); // G1 fica na ponta
    expect(gaps(['G4'], ['G6'])).toEqual([]); // G5 está do outro lado do corredor
  });

  it('não culpa o cliente por um isolado que já existia', () => {
    expect(gaps(['G1', 'G3'], ['G5', 'G6'])).toEqual([]);
  });
});
