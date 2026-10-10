// 52 Private service worker: caches the static shell and hashed assets ONLY. Authentication, engine, history and
// every other /api/ request are online-only and never cached; private responses never enter the cache.
const CACHE = 'sp-static-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // online only, always
  if (url.pathname.startsWith('/assets/')) {
    // hashed, immutable build assets: cache first
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(req).then((hit) => hit || fetch(req).then((res) => (res.ok ? (cache.put(req, res.clone()), res) : res)))));
    return;
  }
  if (req.mode === 'navigate') {
    // the shell: network first, the cached shell only when offline (it then shows the connection-error state)
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put('/', res.clone()));
          return res;
        })
        .catch(() => caches.match('/')),
    );
  }
});
