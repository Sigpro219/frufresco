const CACHE_NAME = 'frufresco-biometria-v4';
const PRECACHE_URLS = [
    '/display/biometria',
    '/manifest-biometria.json',
    '/logosimbolo.png?v=2',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/avatars/m_01.jpg',
    '/avatars/m_02.jpg',
    '/avatars/m_03.jpg',
    '/avatars/m_04.jpg',
    '/avatars/f_01.jpg',
    '/avatars/f_02.jpg',
    '/avatars/f_03.jpg',
    '/avatars/f_04.jpg',
    '/avatars/neutral_01.jpg',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((k) => k.startsWith('frufresco-biometria-') && k !== CACHE_NAME)
                    .map((k) => caches.delete(k))
            )
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Cache-First sobre pesos locales @vladmandic/human, manifiesto, bundles estáticos, íconos, logos y avatares; Network-First sobre shell /display/biometria (excluye sw.js)
    if (
        url.pathname.startsWith('/models/human/') ||
        url.pathname.startsWith('/avatars/') ||
        url.pathname.startsWith('/icons/') ||
        url.pathname.startsWith('/_next/static/') ||
        url.pathname === '/manifest-biometria.json' ||
        url.pathname === '/logosimbolo.png'
    ) {
        event.respondWith(
            caches.match(req, { ignoreSearch: url.pathname !== '/logosimbolo.png' }).then((cached) => {
                if (cached) return cached;
                return fetch(req).then((res) => {
                    if (res && res.status === 200) {
                        const clone = res.clone();
                        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {}));
                    }
                    return res;
                });
            })
        );
    } else if (url.pathname.startsWith('/display/biometria') && url.pathname !== '/display/biometria/sw.js') {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res && res.status === 200) {
                        const clone = res.clone();
                        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {}));
                    }
                    return res;
                })
                .catch(() => caches.match(req, { ignoreSearch: true }).then((m) => m || caches.match('/display/biometria')))
        );
    }
});
