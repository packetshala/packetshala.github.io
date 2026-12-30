// PacketShala in the browser works without internet after the first visit.
// The page itself is always asked from the network first, so a new version is used at once.
const CACHE = 'packetshala-27bd339b9abf';
const FILES = ["./","./assets/es-Du511sV4.js","./assets/index-B9qwDAdj.css","./assets/index-GYjxbz1C.js","./assets/worker-Bi-FetTT.js","./favicon.svg","./icon-192.png","./manifest.webmanifest"];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((all) => Promise.all(all.filter((k) => k.startsWith('packetshala-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return; // the AI service is asked directly
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./', { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
