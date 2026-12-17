/*
 * Service worker do painel /staff (cap. 11, RN-58). Âmbito /staff: o resto do site não é afectado.
 * Páginas e ficheiros estáticos: primeiro a rede, a cópia guardada só quando não há ligação.
 * A API e o Socket.IO vão sempre à rede (a validação sem rede usa o pacote cifrado do dia).
 */
const CACHE = "zap-staff-v2";
const SHELL = ["/staff", "/staff.webmanifest", "/logo.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("zap-staff-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io") || url.pathname.startsWith("/_next/webpack-hmr")) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          void caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const navigate = req.mode === "navigate";
        const hit = await caches.match(req, { ignoreSearch: navigate });
        if (hit) return hit;
        if (navigate) return (await caches.match("/staff")) ?? Response.error();
        return Response.error();
      }),
  );
});
