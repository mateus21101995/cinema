// Cap. 14: noite de estreia, 1.000 utilizadores em simultâneo a ver a programação e o mapa de lugares.
// Critério: p95 da API abaixo de 300 ms e menos de 1% de erros.
//   k6 run -e API=http://localhost/api/v1 test/load/estreia.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const API = __ENV.API || 'http://localhost/api/v1';

export const options = {
  stages: [
    { duration: '1m', target: 1000 },
    { duration: '3m', target: 1000 },
    { duration: '30s', target: 0 },
  ],
  thresholds: { http_req_duration: ['p(95)<300'], http_req_failed: ['rate<0.01'] },
};

export function setup() {
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const sessions = http.get(`${API}/sessions?date=${day}`).json();
  const list = Array.isArray(sessions) ? sessions : sessions.sessions ?? [];
  return { sessionIds: list.slice(0, 20).map((s) => s.id) };
}

export default function ({ sessionIds }) {
  check(http.get(`${API}/movies?status=now`), { filmes: (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);
  const id = sessionIds[Math.floor(Math.random() * sessionIds.length)];
  check(http.get(`${API}/sessions/${id}/seats`), { mapa: (r) => r.status === 200 });
  sleep(2 + Math.random() * 3);
}
