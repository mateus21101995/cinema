// Cap. 14: 200 clientes a tentar reservar os mesmos lugares ao mesmo tempo.
// Critério: no máximo UM cliente consegue cada lugar (zero reservas duplicadas).
//   k6 run -e API=http://localhost:4000/api/v1 test/load/concorrencia.js
// Corre contra a API directamente (não pelo nginx): cada cliente simula um IP próprio
// com X-Forwarded-For, para não esbarrar no limite de pedidos por IP.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const API = __ENV.API || 'http://localhost:4000/api/v1';
const won = new Counter('reservas_ganhas');
const lost = new Counter('reservas_recusadas');

export const options = {
  scenarios: { corrida: { executor: 'per-vu-iterations', vus: 200, iterations: 1, maxDuration: '1m' } },
  thresholds: { reservas_ganhas: ['count<=1'], http_req_failed: ['rate<1'] },
};

export function setup() {
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const sessions = http.get(`${API}/sessions?date=${day}`).json();
  const session = (Array.isArray(sessions) ? sessions : sessions.sessions ?? [])[0];
  if (!session) throw new Error('Sem sessões: corre o seed com SEED_DEMO=true.');
  const map = http.get(`${API}/sessions/${session.id}/seats`).json();
  const free = map.seats.filter((s) => !s.taken && s.kind === 'STANDARD');
  // Dois lugares seguidos no meio da fila (não deixam lugar isolado, RN-14).
  const row = free.filter((s) => s.row === free[Math.floor(free.length / 2)].row).sort((a, b) => a.number - b.number);
  return { sessionId: session.id, seatIds: [row[4].id, row[5].id] };
}

export default function ({ sessionId, seatIds }) {
  const res = http.post(`${API}/holds`, JSON.stringify({ sessionId, seatIds }), {
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${Math.floor(__VU / 250)}.${__VU % 250}` },
  });
  if (res.status === 201) won.add(1);
  else lost.add(1);
  check(res, { 'ganhou (201) ou lugar ocupado (409/422)': (r) => [201, 409, 422].includes(r.status) });
}
