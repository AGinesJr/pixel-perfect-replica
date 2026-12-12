// Badgester service worker — offline SHELL only.
// Hard rule: authentication, resumes, interviews, API and server-function
// responses are NEVER cached. Only the static offline page, manifest,
// favicon, and icons are precached; navigations are network-first with
// the offline page as the fallback, and app HTML is never stored.
const CACHE = "badgester-shell-v1";
const SHELL = [
  "/offline.html",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/icons/workforce-192.png",
  "/icons/workforce-512.png",
  "/icons/badgester-maskable-512.png",
  "/icons/badgester-apple-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isShellAsset(url) {
  return (
    url.pathname === "/offline.html" ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/favicon.ico" ||
    url.pathname.startsWith("/icons/")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Cross-origin (Supabase, fonts, job sources...) is never touched.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Network-first; app pages are never cached, offline gets the shell.
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/offline.html", { ignoreSearch: true }),
      ),
    );
    return;
  }

  if (isShellAsset(url)) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
  // Everything else (JS/CSS bundles, server functions, API): network only.
});
