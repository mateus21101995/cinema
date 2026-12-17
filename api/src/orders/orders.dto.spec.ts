import { normalizePhone } from './orders.dto.js';

describe('RN-80: telemóvel angolano', () => {
  it.each(['923456789', '+244923456789', '244 923 456 789', '00244923456789'])('normaliza %s', (v) =>
    expect(normalizePhone(v)).toBe('+244923456789'),
  );
  it.each(['823456789', '92345678', '+351912345678', ''])('não altera o inválido "%s"', (v) =>
    expect(normalizePhone(v)).toBe(v),
  );
});
