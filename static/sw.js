// Service worker Cairn: сначала сеть (всегда свежий код и данные), без сети — последняя сохранённая копия.
// Работает только по HTTPS (или localhost); по обычному http браузер его не запускает — приложение работает и без него
const CACHE = "cairn-v1";

// Оболочка приложения — сразу в запас при установке, чтобы без сети открывалась даже после первого захода
const SHELL = ["/", "/static/style.css", "/static/i18n.js", "/static/app.js", "/static/wizard.js", "/static/search.js",
  "/static/history.js", "/static/wallet.js", "/static/editor.js", "/static/graph.js", "/static/board.js",
  "/static/filter.js", "/static/materials.js", "/static/activity.js", "/static/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        // удачный ответ сохраняем как запасной на случай, когда сети не будет
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached ?? Response.error())),
  );
});
