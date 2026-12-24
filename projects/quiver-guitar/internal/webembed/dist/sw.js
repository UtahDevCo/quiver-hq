// Serves the saved copy of the app when there's no signal. src/offline/app-cache.ts fills the cache.
const CACHE = 'quiver-app';
const PAGE = '/index.html';
const PATIENCE_MS = 4000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function page(request) {
  const saved = await caches.match(PAGE, { cacheName: CACHE });
  if (!saved) return fetch(request);
  // One bar of signal can hang for a minute, so the saved copy takes over early.
  const late = new Promise((resolve) => setTimeout(() => resolve(saved), PATIENCE_MS));
  const live = fetch(request).then((response) => (response.status >= 500 ? saved : response), () => saved);
  return Promise.race([live, late]);
}

async function file(request) {
  return (await caches.match(request, { cacheName: CACHE })) ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/')) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(file(request));
});
