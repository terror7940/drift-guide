/* 선상 표류·선진입 가이드 service worker — network-first */
const CACHE_NAME = 'drift-guide-v5';
const CORE_ASSETS = [
  './',
  './index.html',
  './style.css?v=6',
  './app.js?v=6',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 실시간 예보 API는 항상 네트워크
  if (url.hostname.endsWith('open-meteo.com')) {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }
  // 지도 타일·폰트는 캐시하지 않음
  if (url.hostname === 'tiles.openfreemap.org') return;

  // 같은 출처 + 라이브러리 CDN: network-first(HTTP 캐시 건너뛰고 재검증), 실패 시 캐시
  event.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok && (url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net')) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => cached || caches.match('./index.html')))
  );
});
