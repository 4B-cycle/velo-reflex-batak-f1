/// <reference lib="webworker" />

const sw = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
);

const CACHE_NAME = "veloreflex-cache-v2";
const ASSETS_TO_CACHE = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./icon.svg",
  "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js",
];

// Installation : mise en cache des fichiers essentiels
sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)),
  );
  sw.skipWaiting();
});

// Activation : nettoyage des anciens caches
sw.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      ),
  );
  sw.clients.claim();
});

// Stratégie Network-First avec fallback sur le cache (hors-ligne)
sw.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  // Ne pas intercepter les requêtes WebRTC / serveur PeerJS
  if (
    event.request.url.includes("peerjs.com") &&
    !event.request.url.endsWith(".js")
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        const clone = networkResponse.clone();
        caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(event.request, clone));
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        return cached || new Response("Hors ligne", { status: 503 });
      }),
  );
});
