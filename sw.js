// Оболочка приложения — в кэш, чтобы открывалось без сети.
// Ядро ffmpeg (31 МБ) кэшируется при первом запуске, когда его запросит страница.
const CACHE = 'clip-relay-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'plan.js', 'montage.js', 'banners.js', 'manifest.webmanifest'];

self.addEventListener('install', (e) =>
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res.ok && url.origin === location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }),
    ),
  );
});
