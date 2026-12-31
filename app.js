// App shell: routing, header, bottom tabs, sheets and focus (IMPLEMENTATION.md §5, Phase 1).
import { parse, href, legacyHashTarget, workspaceTabs } from './router.js';
import { loadTrips } from './storage.js';
import { state, t, tf, e, findTrip, setRenderer, setSheetCloser, navigate, goBack, icon, setLocale, mergeTrips, avatar, announce } from './ui.js';
import { configured } from './config.js';
import { signIn } from './auth.js';
import { account, startAccount, setActiveTrip } from './sync.js';
import { readiness } from './files.js';
import { can, canEditContent, readInviteToken } from './sharing.js';
import { joinView, keepInviteToken, pendingInvite } from './screens/join.js';
import * as tripsScreen from './screens/trips.js';
import * as itineraryScreen from './screens/itinerary.js';
import * as bookingsScreen from './screens/bookings.js';
import * as ideasScreen from './screens/ideas.js';
import * as expensesScreen from './screens/expenses.js';
import { accountView } from './screens/account.js';

const app = document.querySelector('#app');
const top = document.querySelector('#top');
const tabs = document.querySelector('#tabs');
const sheet = document.querySelector('#sheet');

// [view, actions, sheets over the view]
const screens = {
  itinerary: [itineraryScreen.itineraryView, itineraryScreen.actions, itineraryScreen.sheet],
  map: [itineraryScreen.mapView, itineraryScreen.actions, itineraryScreen.sheet],
  bookings: [bookingsScreen.bookingsView, bookingsScreen.actions, bookingsScreen.sheet],
  ticket: [bookingsScreen.ticketView, bookingsScreen.actions],
  ideas: [ideasScreen.ideasView, ideasScreen.actions, ideasScreen.sheet],
  expenses: [expensesScreen.expensesView, expensesScreen.actions, expensesScreen.sheet],
  settle: [expensesScreen.settleView, expensesScreen.actions]
};
const tabOf = { itinerary: 'itinerary', map: 'itinerary', bookings: 'bookings', ticket: 'bookings', ideas: 'ideas', expenses: 'expenses', settle: 'expenses' };
const tabLabel = { itinerary: 'itinerary', bookings: 'bookings', ideas: 'ideaHub', expenses: 'expenses' };

let unmount;
let shownPath = null;
let shownSheet = '';
let shownHtml = '';
let opener = null;
let current = parse(location.href);

// Ready offline: shell cached, snapshot current, and every file marked Save offline present (§4.4). Computed from
// what is actually stored on each render, never kept as a flag. Tapping the status says why.
let fileReadiness = { tripId: '', ready: true, missing: [] };
function checkReadiness(trip) {
  if (!trip?.shared) return;
  void readiness(trip).then(result => {
    const before = JSON.stringify(fileReadiness);
    fileReadiness = { tripId: trip.id, ...result };
    if (JSON.stringify(fileReadiness) !== before) renderHeader();
  });
}

function offlineStatus(trip) {
  const shared = Boolean(trip?.shared);
  const files = !shared || (fileReadiness.tripId === trip.id && fileReadiness.ready);
  let key, kind, detail;
  if (!navigator.onLine) {
    [key, kind] = ['offline', 'off'];
    detail = shared ? (trip.syncedAt ? tf('lastSynced', { time: new Date(trip.syncedAt).toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('neverSynced')) : t('readyHelp');
  } else if (state.ready && (!shared || (trip.complete && files))) {
    [key, kind, detail] = ['offlineReady', 'ready', t('readyHelp')];
  } else {
    [key, kind] = ['notReadyOffline', 'pending'];
    detail = !state.ready ? t('notReadyShell') : !trip.complete ? t('notReadySnapshot')
      : tf('notReadyFiles', { files: fileReadiness.tripId === trip.id ? fileReadiness.missing.join(', ') : '…' });
  }
  return `<details class="status-wrap"><summary class="status ${kind}" role="status"><span class="dot" aria-hidden="true"></span>${t(key)}</summary>
    <p class="status-detail">${e(detail)}</p></details>`;
}

function accountLink() {
  if (!configured() || account.status === 'loading') return '';
  if (account.status !== 'signedIn') return `<a class="pill mist small" href="/account">${t('signIn')}</a>`;
  const name = account.user.user_metadata?.full_name || account.user.email;
  return `<a class="account-link" href="/account" aria-label="${e(t('account') + ' · ' + name)}">${avatar({ userId: account.user.id, name })}</a>`;
}

function renderHeader() {
  document.documentElement.lang = state.locale;
  const workspace = Boolean(tabOf[current.name]);
  document.title = t('brand');
  const trip = workspace && current.params.tripId ? findTrip(current.params.tripId) : null;
  top.innerHTML = workspace
    ? `<a class="back-link" href="/">‹ <span>${t('trips')}</span></a>${offlineStatus(trip)}`
    : `<a class="brand" href="/"><span class="mark" aria-hidden="true">//</span>${t('brand')}</a>
      <div class="top-actions"><label class="language"><span class="sr">${t('language')}</span><select id="language">
        <option value="en" ${state.locale === 'en' ? 'selected' : ''}>EN</option><option value="zh-Hans" ${state.locale === 'zh-Hans' ? 'selected' : ''}>中文</option></select></label>${accountLink()}</div>`;
  top.querySelector('#language')?.addEventListener('change', event => { setLocale(event.target.value); render(); });
}

function renderTabs(trip) {
  const active = tabOf[current.name];
  tabs.hidden = !active || !trip;
  if (tabs.hidden) { tabs.replaceChildren(); return; }
  tabs.setAttribute('aria-label', t('tripDetails'));
  tabs.innerHTML = workspaceTabs.map(name => {
    const query = name === 'itinerary' ? { date: state.days.get(trip.id) } : {};
    return `<a href="${href(name, { tripId: trip.id }, query)}" ${name === active ? 'aria-current="page"' : ''}>${icon(name)}${t(tabLabel[name])}</a>`;
  }).join('');
}

const notAvailable = () => ({
  html: `<section class="empty-state not-available"><h1>${t('notAvailable')}</h1><p class="muted">${t('notAvailableHelp')}</p>
    <a class="pill primary" href="/">${t('goToTrips')}</a></section>`
});

// A trip that isn't on this device may still be a shared trip: wait for the account, or offer sign-in
// and come back to the same route (§5.1).
function missingTrip() {
  if (!current.params.tripId || !configured()) return notAvailable();
  if (account.status === 'loading' || (account.status === 'signedIn' && !account.listed)) {
    return { html: `<p class="empty" role="status">${t('loading')}</p>` };
  }
  if (account.status === 'signedIn') return notAvailable();
  return {
    html: `<section class="empty-state not-available"><h1>${t('signInToOpen')}</h1><p class="muted">${t('signInToOpenHelp')}</p>
      <button type="button" class="primary" data-sign-in>${t('signInGoogle')}</button><a class="pill mist" href="/">${t('goToTrips')}</a></section>`,
    mount(root) {
      root.querySelector('[data-sign-in]').addEventListener('click', () => signIn(location.pathname + location.search).catch(() => announce(t('authFailed'))));
    }
  };
}

// Closing a sheet returns to the page under it: My trips, or the workspace tab the sheet was opened over.
function sheetParent() {
  if (current.name === 'trips' || !current.params.tripId) return '/';
  return href(current.name, { tripId: current.params.tripId }, { date: current.query.date });
}

function renderSheet(view, background) {
  if (current.sheet !== 'import') tripsScreen.resetImport();
  const same = sheet.open && shownSheet === current.sheet;
  // A background refresh leaves a form sheet, an unchanged sheet, or one that is saving as it is.
  if (background && same && (view?.static || state.busy || view?.html === shownHtml)) return;
  if (!view) {
    if (sheet.open) {
      sheet.close();
      [...app.querySelectorAll('a[href]')].find(link => link.getAttribute('href') === opener)?.focus();
    }
    shownSheet = '';
    return;
  }
  sheet.innerHTML = view.html;
  shownHtml = view.html;
  view.mount?.(sheet);
  if (!sheet.open) sheet.showModal();
  if (shownSheet !== current.sheet) (sheet.querySelector('input, textarea, [data-action="close-sheet"]'))?.focus();
  shownSheet = current.sheet;
}

function render({ background = false } = {}) {
  // A confirm dialog in the page (Settle up) stays open through a background refresh; the next render catches up.
  if (background && app.querySelector('dialog[open]')) return;
  current = parse(location.href);
  const tripId = current.params.tripId;
  const trip = tripId ? findTrip(tripId) : null;
  setActiveTrip(tripId && !state.local.some(item => item.id === tripId) ? tripId : null);
  renderHeader();
  checkReadiness(trip);
  renderTabs(trip);
  unmount?.();
  unmount = undefined;
  if (current.name !== 'map') itineraryScreen.resetMap();
  if (current.name !== 'ticket') bookingsScreen.releaseTicket();

  let view;
  if (state.loadFailed) view = { html: `<p class="empty">${t('readError')}</p>` };
  else if (current.name === 'trips') view = { html: tripsScreen.home(), mount: tripsScreen.mountHome };
  else if (current.name === 'account') view = accountView();
  else if (current.name === 'join') view = joinView();
  else if (current.name === 'missing') view = notAvailable();
  else if (!trip) view = missingTrip();
  else view = screens[current.name][0](trip, current);
  // Role-aware controls: hidden here, and refused by the database whatever the UI shows (§3.1).
  for (const element of [app, sheet]) {
    element.dataset.content = trip && !canEditContent(trip, 'bookings') ? 'locked' : '';
    element.dataset.ledger = trip && !canEditContent(trip, 'expenses') ? 'locked' : '';
    element.dataset.plan = trip && !canEditContent(trip, 'plan') ? 'locked' : '';
    element.dataset.edit = trip && !can(trip, 'edit') ? 'no' : '';
  }
  app.innerHTML = view.html;
  unmount = view.mount?.(app);
  const sheetView = !current.sheet || state.loadFailed ? null
    : current.name === 'trips' ? tripsScreen.sheet(current)
    : trip ? screens[current.name]?.[2]?.(trip, current) : null;
  renderSheet(sheetView, background);

  // Move focus to the new screen, but not when only a query (date, filter) or the sheet changed.
  const path = current.name === 'trips' ? '/' : location.pathname;
  if (path !== shownPath && !sheet.open) {
    if (shownPath !== null) { scrollTo(0, 0); app.focus({ preventScroll: true }); }
    shownPath = path;
  }
}
setRenderer(render);
// After an item is deleted from an editor over its sheet, go back to the list instead of showing the missing item.
setSheetCloser(() => {
  if (!sheet.open) return false;
  goBack(sheetParent());
  return true;
});

document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (link.target || link.hasAttribute('download') || link.closest('#editor, #booking-import')) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin) return;
  event.preventDefault();
  if (!current.sheet && parse(url.href).sheet) opener = link.getAttribute('href');
  navigate(url.pathname + url.search, { replace: link.hasAttribute('data-replace') });
});

const readOnlyActions = new Set(['retry-map', 'map-stop', 'ticket-back']);
const planActions = new Set(['stop', 'stop-day', 'idea', 'edit-order', 'move-up', 'move-down']);
const ledgerActions = new Set(['reverse-payment']);
const kindOf = action => planActions.has(action) ? 'plan' : ledgerActions.has(action) ? 'expenses' : 'bookings';
const allowed = (trip, action) => readOnlyActions.has(action) || (action === 'edit-trip' ? can(trip, 'edit') : canEditContent(trip, kindOf(action)));
app.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control || state.busy) return;
  const trip = findTrip(current.params.tripId);
  const action = control.dataset.action;
  const handler = screens[current.name]?.[1][action];
  if (!trip || !handler) return;
  if (!allowed(trip, action)) { if (trip.shared) announce(t('forbidden')); return; }
  handler(trip, control.dataset.id, control);
});

sheet.addEventListener('click', event => {
  if (event.target.closest('[data-action="close-sheet"]') && !state.busy) goBack(sheetParent());
});
sheet.addEventListener('cancel', event => {
  // Escape on the sheet itself. A dismissed file picker also fires a bubbling `cancel`; that one leaves the sheet open.
  if (event.target !== sheet) return;
  event.preventDefault();
  if (!state.busy) goBack(sheetParent());
});

addEventListener('popstate', render);
addEventListener('storage-blocked', () => announce(t('storageBlocked')));
addEventListener('tickets-saved', () => checkReadiness(findTrip(current.params.tripId)));
addEventListener('online', () => { renderHeader(); if (current.name === 'map') render(); });
addEventListener('offline', () => { renderHeader(); if (current.name === 'map') render(); });

const legacy = legacyHashTarget(location.hash);
// An invite token travels in the fragment. Keep it for this tab only and take it out of the address bar (§6.2).
const inviteToken = location.pathname === '/join' ? readInviteToken(location.hash) : null;
if (inviteToken) keepInviteToken(inviteToken);
// Sign-in from My trips or Account returns to `/`. A page load there with an unused invite in this tab resumes
// the join, so the invitation isn't lost behind an empty trip list. Only on load: "Go to trips" from /join stays put.
const resumeJoin = !inviteToken && !legacy && location.pathname === '/' && pendingInvite();
history.replaceState({ depth: 0 }, '', legacy ?? (resumeJoin ? '/join' + location.search : location.pathname + location.search));
try { state.local = await loadTrips(); } catch { state.loadFailed = true; }
mergeTrips();
render();
void startAccount(() => { mergeTrips(); render({ background: true }); });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { state.ready = true; renderHeader(); }).catch(() => {});
}
