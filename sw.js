// MediaRadar: робота як програма і без інтернету.
// Завжди спершу мережа (щоб новини були свіжі), кеш — лише якщо мережі немає.
const CACHE = "mediaradar-v2";
const SHELL = ["./", "index.html", "favicon.svg", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const key = url.pathname.endsWith("/data/news.json") || url.pathname.endsWith("/data/status.json")
    ? url.origin + url.pathname : e.request;          // дані кешуємо без ?t=…
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then((r) => r || caches.match("./")))
  );
});
// Натискання на сповіщення: відкрити новину
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url;
  e.waitUntil(url ? clients.openWindow(url) : clients.matchAll({ type: "window" }).then((w) => w[0]?.focus()));
});
