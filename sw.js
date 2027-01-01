const CACHE = 'trip-manager-v50';
const shell = ['/', '/index.html', '/style.css', '/app.js', '/ui.js', '/router.js', '/countdown.js', '/itinerary.js', '/editors.js',
  '/model.js', '/ledger.js', '/categories.js', '/rates.js', '/storage.js', '/strings.js', '/import-booking.js', '/gmail-import.js', '/trip-draft.js', '/day-map.js',
  '/email-html.js', '/email-structured.js', '/email-senders.js', '/email-import.js',
  '/zones.js', '/booking-opening.js',
  '/calendar.js', '/booking-reminders.js', '/reminder-store.js', '/screens/reminders.js',
  '/config.js', '/auth.js', '/api.js', '/sync.js', '/sharing.js', '/vendor/supabase-2.121.0.js',
  '/plan.js', '/files.js', '/times.js', '/airports.js', '/travelers.js', '/avatars.js', '/booking-kinds.js', '/band.js', '/matching.js', '/screens/account.js', '/screens/join.js', '/screens/people.js', '/screens/journey.js', '/screens/stop.js',
  '/screens/trips.js', '/screens/itinerary.js', '/screens/bookings.js', '/screens/ideas.js', '/screens/expenses.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('trip-manager-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
// Network first, so a deploy (including a new config.js) reaches every device on its next load.
// The cache is refreshed on each successful response and used only when the network fails.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const navigation = event.request.mode === 'navigate';
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(navigation ? '/index.html' : event.request, response.clone());
      return response;
    } catch (error) {
      // Every app route renders from the same shell, so offline navigations fall back to it.
      const cached = await cache.match(navigation ? '/index.html' : event.request);
      if (cached) return cached;
      throw error;
    }
  }));
});
