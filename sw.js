const CACHE = 'trip-manager-v14';
const shell = ['./', './index.html', './style.css', './app.js', './model.js', './storage.js', './strings.js', './import-booking.js', './gmail-import.js', './trip-draft.js', './day-map.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('trip-manager-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    if (event.request.mode === 'navigate') return fetch(event.request).catch(() => cache.match('./index.html'));
    return (await cache.match(event.request)) ?? fetch(event.request);
  }));
});
