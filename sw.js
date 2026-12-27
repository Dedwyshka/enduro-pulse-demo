"use strict";

const CACHE_PREFIX = "enduro-pulse-";
const CACHE_VERSION = "v1";
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const DATA_CACHE = `${CACHE_PREFIX}data-${CACHE_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}static-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([SHELL_CACHE, DATA_CACHE, STATIC_CACHE]);

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./data.js",
  "./manifest.webmanifest",
  "./assets/live-races.json",
  "./assets/live-rentals.json",
  "./assets/live-news.json",
  "./assets/locals-data.json",
  "./assets/locals-extra.json"
];

const STATIC_PREFIXES = [
  "assets/styles/",
  "assets/app/",
  "assets/admin/",
  "assets/fonts/",
  "assets/thumbs/",
  "assets/icons/",
  "assets/bikes/",
  "assets/rentals/",
  "assets/events/",
  "assets/products/",
  "assets/news/",
  "assets/profile/",
  "assets/vendor/"
];

const BYPASS_PREFIXES = [
  "api/",
  "oauth/",
  "auth/",
  "admin/",
  "login",
  "logout",
  "reports",
  "healthz"
];

function getScopePath() {
  try {
    const p = new URL(self.registration?.scope || self.location.href).pathname;
    return p.endsWith("/") ? p : p + "/";
  } catch {
    return "/";
  }
}

function getRelativePath(url) {
  const scopePath = getScopePath();
  if (url.pathname.startsWith(scopePath)) {
    return url.pathname.slice(scopePath.length);
  }
  return url.pathname.replace(/^\/+/, "");
}

function shouldBypass(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (request.headers.has("authorization") || request.headers.has("range")) return true;

  const rel = getRelativePath(url).toLowerCase();
  const rootPath = url.pathname.replace(/^\/+/, "").toLowerCase();
  if (rel === "sw.js" || rootPath === "sw.js") return true;

  for (const prefix of BYPASS_PREFIXES) {
    if (
      rel === prefix ||
      rel.startsWith(prefix) ||
      rootPath === prefix ||
      rootPath.startsWith(prefix)
    ) {
      return true;
    }
  }
  return false;
}

function isNetworkFirstData(relPath) {
  return (
    relPath === "manifest.webmanifest" ||
    relPath === "data.js" ||
    /^assets\/live-[^/]+\.json$/i.test(relPath) ||
    /^assets\/locals-[^/]+\.json$/i.test(relPath) ||
    /^assets\/shop-catalog\.(?:json|js)$/i.test(relPath)
  );
}

function isStaticAsset(relPath) {
  if (relPath === "styles.css" || relPath === "app.js") return true;
  if (/^assets\/[^/]+\.(?:js|css|json|png|jpg|jpeg|webp|avif|svg|woff2)$/i.test(relPath)) {
    return !isNetworkFirstData(relPath);
  }
  return STATIC_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function isCacheableResponse(response) {
  return Boolean(response && response.ok && (response.type === "basic" || response.type === "default"));
}

async function networkFirst(request, cacheName, fallbackKeys = []) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: false })
      || await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    for (const key of fallbackKeys) {
      const fb = await cache.match(key) || await caches.match(key);
      if (fb) return fb;
    }
    throw err;
  }
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (isCacheableResponse(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;
  const relaxed = await cache.match(request, { ignoreSearch: true });
  if (relaxed) return relaxed;
  return new Response("", { status: 503, statusText: "Offline" });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const base = new URL("./", self.registration?.scope || self.location.href);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (rel) => {
          const url = new URL(rel, base).href;
          try {
            const res = await fetch(url, { cache: "no-cache" });
            if (isCacheableResponse(res)) {
              await cache.put(url, res);
            }
          } catch {}
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (shouldBypass(request, url)) return;

  const relPath = getRelativePath(url);
  const isHtmlNav =
    request.mode === "navigate" ||
    relPath === "" ||
    relPath.endsWith("/") ||
    relPath.endsWith(".html");

  if (isHtmlNav) {
    const base = new URL("./", self.registration?.scope || self.location.href);
    event.respondWith(
      networkFirst(request, SHELL_CACHE, [
        new URL("./index.html", base).href,
        new URL("./", base).href
      ])
    );
    return;
  }

  if (isNetworkFirstData(relPath)) {
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }

  if (isStaticAsset(relPath)) {
    event.respondWith(staleWhileRevalidate(request, event));
  }
});
