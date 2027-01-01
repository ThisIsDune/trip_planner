import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

// Development server. Serves the listed browser assets and, like Cloudflare Pages without a 404.html,
// falls back to index.html for app routes such as /trips/:id/itinerary.
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
const assets = new Set([
  'index.html', 'style.css', 'app.js', 'ui.js', 'router.js', 'countdown.js', 'itinerary.js', 'editors.js',
  'strings.js', 'model.js', 'ledger.js', 'categories.js', 'rates.js', 'import-booking.js', 'gmail-import.js', 'storage.js', 'sw.js', 'trip-draft.js', 'day-map.js',
  'email-html.js', 'email-structured.js', 'email-senders.js', 'email-import.js',
  'zones.js', 'booking-opening.js',
  'calendar.js', 'booking-reminders.js', 'reminder-store.js', 'screens/reminders.js',
  'config.js', 'auth.js', 'api.js', 'sync.js', 'sharing.js', 'plan.js', 'files.js', 'times.js', 'airports.js', 'travelers.js', 'avatars.js', 'booking-kinds.js', 'band.js', 'matching.js', 'screens/account.js', 'screens/join.js', 'screens/people.js', 'screens/journey.js', 'screens/stop.js', 'vendor/supabase-2.121.0.js',
  'spikes/calendar.html', 'spikes/calendar.js', 'spikes/storage.html', 'spikes/storage.js',
  'screens/trips.js', 'screens/itinerary.js', 'screens/bookings.js', 'screens/ideas.js', 'screens/expenses.js'
]);
const port = Number(process.env.PORT ?? 5173);

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname.slice(1);
  const asset = assets.has(path) ? path : /\.[a-z0-9]+$/i.test(path) ? null : 'index.html';
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(asset, import.meta.url));
    response.writeHead(200, { 'Content-Type': types[asset.split('.').pop()] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(body);
  } catch {
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Trip Manager running at http://127.0.0.1:${port}`));
