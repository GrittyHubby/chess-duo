/* Daddy's Amazing Chess App service worker — generated at build time (see vite.config.ts). */
const VERSION = '__VERSION__';
// CacheStorage is shared by the whole origin (e.g. every project on <user>.github.io), so
// cache names carry this worker's exact scope and cleanup only touches this scope's caches.
const SCOPE = self.registration.scope;
const SCOPE_PREFIX = 'chess-duo|' + SCOPE + '|';
const CACHE = SCOPE_PREFIX + VERSION;
// 1.0.0–1.0.1 used unscoped names ('chess-duo-<version>'); only the single GitHub Pages
// deployment ever shipped them, so they are migrated away once.
const LEGACY = /^chess-duo-\d+\.\d+\.\d+-[0-9a-f]+$/;
const ASSETS = __ASSETS__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS.map((a) => new URL(a, self.registration.scope).toString()))),
  );
  // First install activates immediately; updates wait until the app asks (so a game isn't reloaded mid-move).
  if (!self.registration.active) self.skipWaiting();
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => (k.startsWith(SCOPE_PREFIX) && k !== CACHE) || LEGACY.test(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // PeerJS broker etc. go straight to the network
  if (req.mode === 'navigate') {
    // App shell: serve the cached page instantly (works offline); the SW update check fetches new versions.
    const index = new URL('./index.html', self.registration.scope).toString();
    event.respondWith(
      caches.open(CACHE).then((c) => c.match(index)).then((hit) => hit || fetch(req)),
    );
    return;
  }
  event.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true })).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
