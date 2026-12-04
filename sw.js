/// <reference lib="webworker" />

const sw = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
);

const CACHE_NAME = "veloreflex-cache-v10";
const ASSETS_TO_CACHE = [
  "./",
  "./index.html",
  "./style.css?v=9",
  "./manifest.json",
  "./icon.svg",
  "./js/state.js",
  "./js/hardware.js",
  "./js/storage.js",
  "./js/coach.js",
  "./js/target-ui.js",
  "./js/network.js",
  "./js/engine.js",
  "./js/guide.js",
  "./js/routines.js",
  "./js/main.js",
  "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js",
];

sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)),
  );
  sw.skipWaiting();
});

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

sw.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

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
