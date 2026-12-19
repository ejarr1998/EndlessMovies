// Kindred service worker: offline app shell, network-first for app code,
// cache-first for posters. API calls (Firestore, Functions) are never cached here.
const VERSION = 'kindred-v26';
const SHELL = ['/', '/index.html', '/styles.css', '/js/app.js', '/js/loaders.js', '/js/firebase.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Posters and provider logos: cache-first.
  if (url.hostname === 'image.tmdb.org') {
    e.respondWith(caches.open(VERSION + '-img').then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }

  // Same-origin app shell (not Firebase reserved URLs): network-first, fall back to cache.
  if (url.origin === location.origin && (!url.pathname.startsWith('/__/') || url.pathname === '/__/firebase/init.json')) {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(VERSION).then((c) => c.put(req.mode === 'navigate' ? '/index.html' : req, copy));
      return res;
    }).catch(async () => (await caches.match(req)) || (req.mode === 'navigate' ? caches.match('/index.html') : Response.error())));
    return;
  }

  // Firebase SDK and fonts: stale-while-revalidate.
  if (url.hostname === 'www.gstatic.com' || url.hostname.startsWith('fonts.')) {
    e.respondWith(caches.open(VERSION + '-lib').then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((res) => { c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    }));
  }
});
