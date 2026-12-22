// Service Worker: hält die App-Dateien auf iPhone/iPad vor, damit der Rezeptrechner auch ohne Verbindung zur NAS startet.
// Online wird immer zuerst die NAS gefragt (so kommen Updates sofort an), offline der gespeicherte Stand genutzt.
const CACHE = 'rezeptrechner-v5';
const SHELL = ['./', 'index.html', 'nas.js', 'buero.js', 'buero.css', 'rechnen.js', 'pdfjs/pdf.js', 'pdfjs/pdf.worker.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(e.request, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (res.ok) { cache.put(e.request, res.clone()); return res; }
      // z. B. 403 außerhalb des Heimnetzes: lieber den gespeicherten Stand zeigen
      const hit = await cache.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await cache.match('index.html'));
      return hit || res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await cache.match('index.html'));
      return hit || Response.error();
    }
  })());
});
