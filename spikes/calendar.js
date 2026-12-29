// Phase 0 spike: browser token flow + events.insert with a client-assigned ID (IMPLEMENTATION.md §6.7).
import { config } from '/config.js';

const scope = 'https://www.googleapis.com/auth/calendar.events.owned';
const api = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const log = line => { document.querySelector('#log').textContent += line + '\n'; };

const loadIdentity = () => new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.onload = () => resolve(globalThis.google.accounts.oauth2);
  script.onerror = () => reject(new Error('Could not load Google Identity Services'));
  document.head.append(script);
});

const token = oauth => new Promise((resolve, reject) => {
  oauth.initTokenClient({
    client_id: config.googleClientId, scope,
    callback: response => response.access_token && oauth.hasGrantedAllScopes(response, scope) ? resolve(response.access_token) : reject(new Error('Calendar scope not granted: ' + (response.error ?? ''))),
    error_callback: error => reject(new Error('Popup failed: ' + error.type))
  }).requestAccessToken({ prompt: 'consent' });
});

// Calendar event IDs use base32hex characters (0-9, a-v), 5–1024 long.
const eventId = () => 'tm' + [...crypto.getRandomValues(new Uint8Array(20))].map(byte => '0123456789abcdefghijklmnopqrstuv'[byte % 32]).join('');

async function call(accessToken, method, url, body) {
  const response = await fetch(url, { method, headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { status: response.status, data };
}

document.querySelector('#run').addEventListener('click', async () => {
  document.querySelector('#log').textContent = '';
  try {
    if (!config.googleClientId) throw new Error('config.googleClientId is empty: run the Phase 0 wizard first');
    const accessToken = await token(await loadIdentity());
    log('✓ token granted for ' + scope);
    const id = eventId();
    const start = new Date(Date.now() + 3600000);
    const reminderId = crypto.randomUUID();
    const event = {
      id, summary: 'Trip Manager spike: booking opens', description: location.origin + '/trips/spike/bookings/spike',
      start: { dateTime: start.toISOString() }, end: { dateTime: new Date(start.getTime() + 300000).toISOString() },
      transparency: 'transparent', visibility: 'private',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }, { method: 'popup', minutes: 0 }] },
      extendedProperties: { private: { tripManagerReminderId: reminderId } }
    };
    const insert = await call(accessToken, 'POST', api, event);
    log(`${insert.status === 200 ? '✓' : '✗'} insert → ${insert.status} ${insert.data?.htmlLink ?? JSON.stringify(insert.data?.error ?? '')}`);
    const replay = await call(accessToken, 'POST', api, event);
    log(`${replay.status === 409 ? '✓' : '✗'} replay with same ID → ${replay.status} (expect 409 duplicate)`);
    const read = await call(accessToken, 'GET', `${api}/${id}`);
    const owned = read.data?.extendedProperties?.private?.tripManagerReminderId === reminderId;
    log(`${read.status === 200 && owned ? '✓' : '✗'} get by ID → ${read.status}, extended property matches: ${owned}`);
    log(`  reminders: ${JSON.stringify(read.data?.reminders)} · transparency: ${read.data?.transparency} · visibility: ${read.data?.visibility}`);
    const remove = await call(accessToken, 'DELETE', `${api}/${id}`);
    log(`${remove.status === 204 ? '✓' : '✗'} delete → ${remove.status}`);
    const gone = await call(accessToken, 'GET', `${api}/${id}`);
    log(`  after delete, get → ${gone.status} status=${gone.data?.status ?? ''} (404 or "cancelled" both mean removed)`);
  } catch (error) { log('✗ ' + error.message); }
});
