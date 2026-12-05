/// <reference lib="webworker" />

const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

const CACHE_NAME = 'veloreflex-cache-v15';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './style.css?v=15',
  './manifest.json',
  './icon.svg',
  './js/state.js',
  './js/hardware.js',
  './js/storage.js',
  './js/security.js',
  './js/integrations.js',
  './js/coach.js',
  './js/target-ui.js',
  './js/network.js',
  './js/engine.js',
  './js/mode-diagrams.js',
  './js/modes/batak.js',
  './js/modes/decision.js',
  './js/modes/radiods.js',
  './js/modes/spatial.js',
  './js/modes/special.js',
  './js/guide.js',
  './js/routines.js',
  './js/main.js',
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'
];

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  sw.skipWaiting();
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  sw.clients.claim();
});

sw.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = event.request.url;
  if (
    url.includes('intervals.icu') ||
    url.includes('googleapis.com') ||
    (url.includes('peerjs.com') && !url.endsWith('.js'))
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        const clone = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        return cached || new Response('Hors ligne', { status: 503 });
      })
  );
});