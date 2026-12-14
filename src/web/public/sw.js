/* Toothful service worker.
 * - App files: saved on first load, so the app opens with no signal.
 * - GET /api/*: network first. A good answer is saved. With no signal, the saved copy is used and
 *   marked with the header X-Toothful-Offline: 1 (the app then shows "No signal" and blocks changes).
 * - Changes (POST/PUT/PATCH/DELETE) never come from the cache.
 * - The page posts {type:"clear-data"} on log out to remove saved data.
 */
const VERSION = "v2";
const SHELL = `toothful-shell-${VERSION}`;
const API = "toothful-api";
const NO_SIGNAL = "No signal. You can only view data now.";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon.svg"])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("toothful-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "clear-data") event.waitUntil(caches.delete(API));
});

const offlineJson = () =>
  new Response(JSON.stringify({ error: NO_SIGNAL }), {
    status: 503,
    headers: { "Content-Type": "application/json", "X-Toothful-Offline": "1" },
  });

async function apiGet(request) {
  const cache = await caches.open(API);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    // Log out or expired session: saved data must not stay on the phone.
    if (res.status === 401) caches.delete(API);
    // A staff role changed: drop the saved copy of what this role cannot open now.
    if (res.status === 403) cache.delete(request);
    return res;
  } catch {
    const hit = await cache.match(request);
    if (!hit) return offlineJson();
    const headers = new Headers(hit.headers);
    headers.set("X-Toothful-Offline", "1");
    return new Response(hit.body, { status: hit.status, headers });
  }
}

async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put("/", res.clone());
    return res;
  } catch {
    return (await cache.match("/")) || new Response("No signal", { status: 503 });
  }
}

async function asset(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/webhooks/")) return;
  if (url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/api/public/")) return;
  // Patient files (x-rays) stay out of the cache.
  if (/\/attachments\/\d+\/file$/.test(url.pathname)) return;
  if (url.pathname.startsWith("/api/")) return event.respondWith(apiGet(request));
  if (request.mode === "navigate") return event.respondWith(page(request));
  if (url.pathname === "/manifest.webmanifest") {
    return event.respondWith(fetch(request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(request, copy)); }
      return res;
    }).catch(async () => (await caches.match(request)) || new Response("{}", { headers: { "Content-Type": "application/manifest+json" } })));
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) return event.respondWith(asset(request));
});
