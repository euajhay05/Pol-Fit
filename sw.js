/* Pol Fit service worker: network first for the app files, cached copy when offline.
   Supabase calls are cross origin and always go to the network. */
const CACHE = 'pol-fit-v12';
const SHELL = ['./', './index.html', './app.js?v=11', './manifest.json', './favicon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('pol-fit-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try { const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }); if (res.ok) cache.put(req, res.clone()); return res; }
    catch { return (await cache.match(req)) || (await cache.match('./index.html')) || Response.error(); }
  })());
});
