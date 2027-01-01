/* Nerot Study Bible - offline support for the web version. */
const VERSION = '1.5.0';
const SHELL = `nerot-shell-${VERSION}`;
const DATA = 'nerot-data';
const SHELL_FILES = ["./","index.html","styles.css","mobile.css","web-bridge.js","canon.js","vendor/fflate.js","vendor/sql-wasm.js","vendor/sql-wasm.wasm","importer.js","plans.js","app.js","mobile.js","manifest.webmanifest","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('nerot-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const isData = url.pathname.includes('/data/') && !/\/data\/(index|files)\.json$/.test(url.pathname);
  if (isData) {
    // Bible texts and books: keep a copy the first time they are read, then serve from the device.
    e.respondWith(caches.open(DATA).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // App files: answer from the device straight away, refresh in the background.
  e.respondWith(caches.open(SHELL).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') { const idx = await c.match('./index.html'); if (idx) return idx; }
    return new Response('Offline', { status: 503 });
  }));
});
