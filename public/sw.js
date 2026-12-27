/* FileWorks Service Worker — Offline App-Shell & Safe Chunk Cache */
const SHELL_CACHE = 'fileworks-shell-v8';
const RUNTIME_CACHE = 'fileworks-runtime-v8';

const CORE_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './favicon.ico',
  './assets/fileworks-logo.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './privacy.html',
  './terms.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          CORE_SHELL_ASSETS.map((relUrl) => cache.add(new Request(relUrl, { cache: 'reload' })))
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isExpectedAssetResponse(pathname, response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  // Guard against GitHub Pages 404.html / SPA HTML fallback poisoning JS or CSS caches
  if (/\.(?:js|mjs)$/i.test(pathname)) {
    return (
      !contentType.includes('text/html') &&
      (contentType.includes('javascript') || contentType.includes('ecmascript') || contentType === '')
    );
  }
  if (/\.css$/i.test(pathname)) {
    return !contentType.includes('text/html') && (contentType.includes('css') || contentType === '');
  }
  if (pathname.includes('/assets/')) {
    return !contentType.includes('text/html');
  }
  return true;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept cross-origin Auth/Firebase/Font/API or same-origin /api/ requests
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/') || url.pathname.includes('/__/auth/')) return;
  if (url.pathname.endsWith('sw.js')) return;

  // Navigation requests (?source=twa, ?source=pwa, etc.): Strict Network-First with cache: 'no-store'
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-store' }))
        .then((response) => {
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (response && response.ok && ct.includes('text/html')) {
            const clone = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('./index.html', clone));
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match('./index.html')) ||
            (await caches.match('./')) ||
            (await caches.match(request, { ignoreSearch: true }));
          return cached || Response.error();
        })
    );
    return;
  }

  // Hashed JS/CSS/WASM assets: Network-First so newly deployed chunks always win; falls back offline
  if (url.pathname.includes('/assets/') || /\.(?:js|mjs|css|wasm)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((networkResp) => {
          if (isExpectedAssetResponse(url.pathname, networkResp)) {
            const copy = networkResp.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
            return networkResp;
          }
          return caches.match(request).then((cached) => cached || networkResp);
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error()))
    );
    return;
  }

  // Icons/manifests/static images: Stale-While-Revalidate (never cache HTML error responses)
  event.respondWith(
    caches.match(request, { ignoreSearch: false }).then((cached) => {
      const fetchPromise = fetch(request)
        .then((networkResp) => {
          if (isExpectedAssetResponse(url.pathname, networkResp)) {
            const copy = networkResp.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkResp;
        })
        .catch(() => cached || Response.error());

      return cached || fetchPromise;
    })
  );
});
