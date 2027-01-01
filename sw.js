const CACHE_NAME = 'chamthi-cv1239-v1.1.012';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];
const IMMUTABLE_CDNS = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'
];
const CDN_ASSETS = ['https://cdn.tailwindcss.com'].concat(IMMUTABLE_CDNS);

async function cleanResponse(res) {
  if (!res || res.type === 'opaque' || !res.redirected) return res;
  const body = await res.blob();
  const headers = new Headers(res.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(body, { status: res.status, statusText: res.statusText, headers: headers });
}

async function cacheUrlSafe(cache, url, isCore) {
  try {
    const req = isCore ? new Request(url, { cache: 'reload' }) : new Request(url, { mode: 'cors' });
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque') && res.status !== 206) {
      const cleaned = await cleanResponse(res);
      await cache.put(url, cleaned);
      return;
    }
  } catch (e) {}
  if (!isCore) {
    try {
      const opaqueRes = await fetch(new Request(url, { mode: 'no-cors' }));
      if (opaqueRes && opaqueRes.type === 'opaque') {
        await cache.put(url, opaqueRes);
      }
    } catch (e) {}
  }
}

function fetchWithTimeout(url, opts, ms) {
  if (typeof AbortController === 'undefined') return fetch(url, opts);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, Object.assign({}, opts, { signal: ctrl.signal })).finally(() => clearTimeout(timer));
}

async function handleNavigate(req, onCacheWrite) {
  const cache = await caches.open(CACHE_NAME);
  const cachedFallback = async () =>
    (await cache.match(req, { ignoreSearch: true })) ||
    (await cache.match('./index.html')) ||
    (await cache.match('./'));
  if (self.navigator && self.navigator.onLine === false) {
    return (await cachedFallback()) || Response.error();
  }
  let netRes = null;
  try {
    netRes = await fetchWithTimeout(req.url, { cache: 'no-cache' }, 3500);
    if (netRes && netRes.ok) {
      const cleaned = await cleanResponse(netRes);
      const writes = [cache.put('./index.html', cleaned.clone())];
      if (req.url !== new URL('./index.html', self.location.href).href) {
        writes.push(cache.put(req, cleaned.clone()));
      }
      onCacheWrite(Promise.allSettled(writes));
      return cleaned;
    }
  } catch (e) {}
  const fb = await cachedFallback();
  return fb || netRes || Response.error();
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled([
        ...CORE_ASSETS.map((u) => cacheUrlSafe(cache, u, true)),
        ...CDN_ASSETS.map((u) => cacheUrlSafe(cache, u, false))
      ])
    )
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('chamthi-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (!e.data) return;
  if (e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data.type === 'UNREGISTER_SELF') self.registration.unregister().catch(() => {});
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith('http')) return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.endsWith('/sw.js')) return;
  const isSameOrigin = url.origin === self.location.origin;
  const isNavigate = isSameOrigin && (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html'));
  if (isNavigate) {
    let cacheWrite = Promise.resolve();
    const navRes = handleNavigate(req, (p) => { cacheWrite = p; });
    e.respondWith(navRes);
    e.waitUntil(navRes.then(() => cacheWrite).catch(() => {}));
    return;
  }
  const isImmutable = IMMUTABLE_CDNS.indexOf(req.url) !== -1 || url.hostname === 'fonts.gstatic.com' || url.pathname.indexOf('/webfonts/') !== -1;
  if (isImmutable) {
    e.respondWith(
      caches.open(CACHE_NAME).then((c) => c.match(req)).then((cached) => {
        if (cached) return cached;
        return fetch(req).then(async (netRes) => {
          if (netRes && (netRes.ok || netRes.type === 'opaque') && netRes.status !== 206) {
            try {
              const c = await caches.open(CACHE_NAME);
              const cleaned = await cleanResponse(netRes.clone());
              await c.put(req, cleaned);
            } catch (err) {}
          }
          return netRes;
        }).catch(() => new Response('', { status: 503, statusText: 'Offline' }));
      })
    );
    return;
  }
  const bgUpdate = (self.navigator && self.navigator.onLine === false)
    ? Promise.resolve(null)
    : fetch(req).then(async (netRes) => {
        if (netRes && (netRes.ok || netRes.type === 'opaque') && netRes.status !== 206) {
          try {
            const c = await caches.open(CACHE_NAME);
            const cleaned = await cleanResponse(netRes.clone());
            await c.put(req, cleaned);
          } catch (err) {}
        }
        return netRes;
      }).catch(() => null);
  e.waitUntil(bgUpdate);
  e.respondWith(
    caches.open(CACHE_NAME).then((c) => c.match(req)).then((cached) => {
      if (cached) return cached;
      return bgUpdate.then((netRes) => netRes || new Response('', { status: 503, statusText: 'Offline' }));
    })
  );
});