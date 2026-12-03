/* LevelNLearn service worker (hand written).
 * - Precaches the app shell. The list below is filled in at build time by the
 *   precache plugin in vite.config.js (see scripts/vite-precache-plugin.js).
 * - Navigations: network first, fall back to the cached shell when offline.
 * - /api/* and /health* are NEVER cached or intercepted.
 */
const VERSION = '__SW_VERSION__';
const PRECACHE = '__PRECACHE_LIST__';
const CACHE = `lnl-shell-${VERSION}`;
const SHELL = '/index.html';

const precacheUrls = () => {
  try {
    const list = JSON.parse(PRECACHE);
    return Array.isArray(list) ? list : [];
  } catch {
    return []; // unreplaced placeholder (dev): nothing to precache
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // Individually, so one missing asset cannot abort the whole install.
      await Promise.all(precacheUrls().map((u) => cache.add(u).catch(() => {})));
      await cache.add(SHELL).catch(() => {});
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('lnl-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname.startsWith('/health')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(SHELL, res.clone())).catch(() => {});
          return res;
        })
        .catch(async () => (await caches.match(SHELL, { ignoreVary: true })) || Response.error())
    );
    return;
  }

  // Hashed build assets and icons: cache first.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
        return res;
      }))
    );
  }
});
