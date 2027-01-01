// Account session and shared-trip sync (IMPLEMENTATION.md §4.2, §4.4).
// Refresh on route entry, focus, reconnect and a 10-second foreground poll. Each refresh reads only trip.revision
// and fetches the full snapshot when it changed. Snapshots are cached per account; sign-out deletes the cache.
import { configured } from './config.js';
import { authClient, currentUser, signOut } from './auth.js';
import { disconnectCalendar } from './calendar.js';
import { accountStore, dropAccount } from './storage.js';
import * as api from './api.js';
import { fromSnapshot, reconcile } from './sharing.js';
import { cleanStaleUploads, evictFiles } from './files.js';

const POLL_MS = 10_000;

export const account = {
  status: configured() ? 'loading' : 'off', // off | loading | signedOut | signedIn | unavailable
  user: null,
  trips: [],
  syncedAt: null,
  listed: false, // The first list attempt finished, successfully or not.
  avatar: undefined // The chosen face key once loaded or picked here (null: none picked); undefined: not known yet.
};

let store;
let notify = () => {};
let activeTrip = null;
let timer;
const inFlight = new Map();

const changed = () => notify();
const once = (key, task) => {
  if (!inFlight.has(key)) inFlight.set(key, task().finally(() => inFlight.delete(key)));
  return inFlight.get(key);
};

function setTrips(trips) {
  const before = JSON.stringify(account.trips);
  account.trips = trips;
  if (JSON.stringify(trips) !== before) changed();
}

export async function startAccount(onChange) {
  notify = onChange;
  if (!configured()) return;
  try { account.user = await currentUser(); } catch { account.status = 'unavailable'; changed(); return; }
  if (!account.user) { account.status = 'signedOut'; changed(); return; }
  account.status = 'signedIn';
  store = accountStore(account.user.id);
  try { account.trips = await store.all(); } catch { account.trips = []; }
  changed();
  // Until this arrives (or offline), faces use the avatar on the saved members, then the default.
  const userId = account.user.id;
  void api.myAvatar(userId).then(key => {
    if (account.user?.id === userId && account.avatar === undefined) { account.avatar = key; changed(); }
  }, () => {});

  (await authClient()).auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT' && account.user) void wipe(); });
  const refresh = () => { void (activeTrip ? refreshTrip(activeTrip) : refreshList()); };
  addEventListener('focus', refresh);
  addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  timer = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) refresh(); }, POLL_MS);
  await refreshList();
  if (activeTrip) await refreshTrip(activeTrip);
}

export const refreshList = () => once('list', async () => {
  if (account.status !== 'signedIn') return;
  let rows;
  try { rows = await api.listTrips(); } catch {
    if (!account.listed) { account.listed = true; changed(); }
    return;
  }
  account.listed = true;
  const syncedAt = Date.now();
  const { trips, removed } = reconcile(account.trips, rows, syncedAt);
  account.syncedAt = syncedAt;
  // Saving the copy on this device never holds up the screen.
  void store.replace(trips, removed).catch(() => {});
  setTrips(trips);
  if (removed.length) void evictFiles().catch(() => {});
});

// Lost access to one trip removes only that trip's cached copy.
async function forget(tripId) {
  void store.remove(tripId).catch(() => {});
  setTrips(account.trips.filter(trip => trip.id !== tripId));
  void evictFiles().catch(() => {});
}

// The account database, for ticket file copies (files.js). Null when signed out.
export const accountFiles = () => (account.status === 'signedIn' ? store : null);

export const refreshTrip = (tripId, { force = false } = {}) => once('trip:' + tripId, async () => {
  if (account.status !== 'signedIn') return;
  const cached = account.trips.find(trip => trip.id === tripId);
  try {
    if (!force && cached?.complete) {
      const revision = await api.revision(tripId);
      if (revision === null) return forget(tripId);
      if (revision === cached.revision) return;
    }
    const snapshot = await api.snapshot(tripId);
    if (!snapshot) return cached ? forget(tripId) : undefined;
    const trip = fromSnapshot(snapshot, Date.now());
    void store.put(trip).catch(() => {});
    setTrips(cached ? account.trips.map(item => item.id === tripId ? trip : item) : [...account.trips, trip]);
    if (snapshot.staleUploads?.length) void cleanStaleUploads(trip, snapshot.staleUploads).catch(() => {});
    void evictFiles().catch(() => {});
  } catch {
    // Offline or a provider error: keep showing the saved copy.
  }
});

// Called on every render with the trip in the route (or null), so entering a trip refreshes it at once.
export function setActiveTrip(tripId) {
  if (tripId === activeTrip) return;
  activeTrip = tripId;
  if (tripId && account.status === 'signedIn') void refreshTrip(tripId);
}

async function wipe() {
  disconnectCalendar();
  const user = account.user;
  clearInterval(timer);
  await store?.close();
  if (user) await dropAccount(user.id);
  Object.assign(account, { status: 'signedOut', user: null, trips: [], syncedAt: null, listed: false, avatar: undefined });
  changed();
}

// Shows the new face at once and saves it; on failure the previous face comes back and the error is rethrown.
export async function chooseAvatar(key) {
  if (account.status !== 'signedIn') return;
  const before = account.avatar;
  account.avatar = key;
  changed();
  try { await api.setAvatar(key); } catch (error) {
    account.avatar = before;
    changed();
    throw error;
  }
  void (activeTrip ? refreshTrip(activeTrip, { force: true }) : refreshList());
}

export async function signOutAccount() {
  try { await signOut(); } catch {
    // Never stay signed in by accident: drop the saved Supabase session from this browser directly.
    try { for (const key of Object.keys(localStorage)) if (/^sb-.+-auth-token/.test(key)) localStorage.removeItem(key); } catch {}
  }
  await wipe();
}
