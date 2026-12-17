/* Cinema: service worker de "Os meus bilhetes" (cap. 2.6, 3.3).
 *
 * Só trata da página dos bilhetes e dos ficheiros estáticos de que ela precisa, para abrir sem
 * internet. Os dados dos bilhetes (e o QR) ficam no localStorage, guardados pela própria página.
 * Nunca intercepta /api, /staff, /admin nem o Socket.IO: esses pedidos seguem sempre para a rede.
 */
const CACHE = "zap-bilhetes-v2";
const TICKETS_PAGE = "/conta/bilhetes";
const MAX_ASSETS = 200;

const bypass = (url) =>
  url.origin !== self.location.origin ||
  /^\/(api|staff|admin|socket\.io)(\/|$)/.test(url.pathname) ||
  url.pathname.startsWith("/_next/webpack-hmr");

const isAsset = (url) =>
  url.pathname.startsWith("/_next/static/") ||
  url.pathname.startsWith("/posters/") ||
  /^\/(logo\.png|icon-512\.png|favicon\.ico|manifest\.webmanifest)$/.test(url.pathname);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(TICKETS_PAGE, { credentials: "same-origin" })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("zap-bilhetes-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// A página dos bilhetes envia a lista dos ficheiros que carregou antes de o service worker estar activo.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-tickets-page") return;
  const urls = (event.data.urls || [])
    .map((u) => new URL(u, self.location.origin))
    .filter((u) => !bypass(u) && isAsset(u))
    .map((u) => u.href);
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.add(new Request(TICKETS_PAGE, { credentials: "same-origin" })).catch(() => undefined);
      await Promise.all(urls.map((u) => cache.add(u).catch(() => undefined)));
      await trim(cache);
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (bypass(url)) return;

  if (request.mode === "navigate") {
    if (url.pathname === TICKETS_PAGE) {
      // Rede primeiro (bilhetes actualizados); sem rede, a última cópia.
      event.respondWith(
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then((c) => c.put(TICKETS_PAGE, copy)));
            }
            return response;
          })
          .catch(() => caches.match(TICKETS_PAGE).then((r) => r || Response.error())),
      );
    } else if (url.pathname.startsWith("/conta")) {
      // Outras páginas da conta sem internet: mostra os bilhetes guardados.
      event.respondWith(fetch(request).catch(() => caches.match(TICKETS_PAGE).then((r) => r || Response.error())));
    }
    return;
  }

  if (isAsset(url)) {
    // Rede primeiro, para nunca servir código antigo com ligação; a cópia guardada só serve sem internet.
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Só actualiza o que já pertence à página dos bilhetes (a cache não cresce com o resto do site).
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((c) => c.match(request).then((hit) => (hit ? c.put(request, copy) : undefined))));
          }
          return response;
        })
        .catch(() => caches.match(request).then((r) => r || Response.error())),
    );
  }
});

async function trim(cache) {
  const keys = await cache.keys();
  const assets = keys.filter((k) => new URL(k.url).pathname !== TICKETS_PAGE);
  for (const old of assets.slice(0, Math.max(0, assets.length - MAX_ASSETS))) await cache.delete(old);
}
