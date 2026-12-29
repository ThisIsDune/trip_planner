const CACHE = 'trip-manager-v16';
const shell = ['/', '/index.html', '/style.css', '/app.js', '/ui.js', '/router.js', '/countdown.js', '/itinerary.js', '/editors.js',
  '/model.js', '/storage.js', '/strings.js', '/import-booking.js', '/gmail-import.js', '/trip-draft.js', '/day-map.js',
  '/config.js', '/auth.js', '/screens/account.js',
  '/screens/trips.js', '/screens/itinerary.js', '/screens/bookings.js', '/screens/ideas.js', '/screens/expenses.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('trip-manager-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    // Every app route renders from the same shell, so offline navigations fall back to it.
    if (event.request.mode === 'navigate') return fetch(event.request).catch(() => cache.match('/index.html'));
    return (await cache.match(event.request)) ?? fetch(event.request);
  }));
});
