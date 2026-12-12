/* Linkpii Church Management — service worker.
 *
 * What it does: keeps the app's own files (pages shell, scripts, styles,
 * icons) on the device so the installed app can open without a connection.
 *
 * What it deliberately does NOT do: it never touches requests to the
 * backend API (/api/... — only page navigations, build files and icons are
 * handled below, everything else goes straight to the network), and it
 * never stores anything about people, attendance or money. Offline, the
 * screens open but show no live data and saving is not possible.
 *
 * Bump VERSION to force every device to drop its old cached files.
 */
const VERSION = "v2";
const STATIC_CACHE = `linkpii-static-${VERSION}`;
const PAGE_CACHE = `linkpii-pages-${VERSION}`;
const MAX_PAGES = 40;

const PRECACHE = ["/offline.html", "/icons/icon-192.png", "/icons/icon-512.png", "/linkpii-logo.jpg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("linkpii-") && k !== STATIC_CACHE && k !== PAGE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimPages() {
  const cache = await caches.open(PAGE_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_PAGES; i++) await cache.delete(keys[i]);
}

// Opening a page: always try the network first so a new deploy is picked up
// immediately; only when that fails fall back to the saved copy of that page,
// then to the friendly offline page.
async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic" && !response.redirected) {
      const copy = response.clone();
      caches
        .open(PAGE_CACHE)
        .then((cache) => cache.put(request, copy))
        .then(trimPages)
        .catch(() => {});
    }
    return response;
  } catch {
    const cached = await caches.match(request, { cacheName: PAGE_CACHE });
    if (cached) return cached;
    const offline = await caches.match("/offline.html", { cacheName: STATIC_CACHE });
    return (
      offline ||
      new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } })
    );
  }
}

// Build files under /_next/static/ have a fingerprint in their name, so a
// saved copy is never out of date — serve it instantly, fetch only if missing.
async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: STATIC_CACHE });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    const copy = response.clone();
    caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

// Icons and the logo: show the saved copy now, refresh it in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok && response.type === "basic") cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || refresh;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Anything on another origin: leave to the network.
  if (url.origin !== self.location.origin) return;
  // The API is on this origin now: never cache or answer it from here.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (url.pathname.startsWith("/icons/") || url.pathname === "/linkpii-logo.jpg") {
    event.respondWith(staleWhileRevalidate(request));
  }
  // Everything else (page data requests, etc.) is untouched.
});
