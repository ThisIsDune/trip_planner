// App shell: routing, header, bottom tabs, sheets and focus (IMPLEMENTATION.md §5, Phase 1).
import { parse, href, legacyHashTarget, workspaceTabs } from './router.js';
import { loadTrips } from './storage.js';
import { state, t, findTrip, setRenderer, navigate, goBack, icon, setLocale } from './ui.js';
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

const screens = {
  itinerary: [itineraryScreen.itineraryView, itineraryScreen.actions],
  map: [itineraryScreen.mapView, itineraryScreen.actions],
  bookings: [bookingsScreen.bookingsView, bookingsScreen.actions],
  ticket: [bookingsScreen.ticketView, bookingsScreen.actions],
  ideas: [ideasScreen.ideasView, ideasScreen.actions],
  expenses: [expensesScreen.expensesView, expensesScreen.actions]
};
const tabOf = { itinerary: 'itinerary', map: 'itinerary', bookings: 'bookings', ticket: 'bookings', ideas: 'ideas', expenses: 'expenses' };
const tabLabel = { itinerary: 'itinerary', bookings: 'bookings', ideas: 'ideaHub', expenses: 'expenses' };

let unmount;
let shownPath = null;
let shownSheet = '';
let opener = null;
let current = parse(location.href);

function offlineStatus() {
  const [key, kind] = !navigator.onLine ? ['offline', 'off'] : state.ready ? ['offlineReady', 'ready'] : ['notReadyOffline', 'pending'];
  return `<span class="status ${kind}" role="status"><span class="dot" aria-hidden="true"></span>${t(key)}</span>`;
}

function renderHeader() {
  document.documentElement.lang = state.locale;
  const workspace = Boolean(tabOf[current.name]);
  document.title = t('brand');
  top.innerHTML = workspace
    ? `<a class="back-link" href="/">‹ <span>${t('trips')}</span></a>${offlineStatus()}`
    : `<a class="brand" href="/"><span class="mark" aria-hidden="true">//</span>${t('brand')}</a>
      <label class="language"><span class="sr">${t('language')}</span><select id="language">
        <option value="en" ${state.locale === 'en' ? 'selected' : ''}>EN</option><option value="zh-Hans" ${state.locale === 'zh-Hans' ? 'selected' : ''}>中文</option></select></label>`;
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

function renderSheet(view) {
  if (current.sheet !== 'import') tripsScreen.resetImport();
  if (!view) {
    if (sheet.open) {
      sheet.close();
      [...app.querySelectorAll('a[href]')].find(link => link.getAttribute('href') === opener)?.focus();
    }
    shownSheet = '';
    return;
  }
  sheet.innerHTML = view.html;
  view.mount?.(sheet);
  if (!sheet.open) sheet.showModal();
  if (shownSheet !== current.sheet) (sheet.querySelector('input, textarea, [data-action="close-sheet"]'))?.focus();
  shownSheet = current.sheet;
}

function render() {
  current = parse(location.href);
  const trip = current.params.tripId ? findTrip(current.params.tripId) : null;
  renderHeader();
  renderTabs(trip);
  unmount?.();
  unmount = undefined;
  if (current.name !== 'map') itineraryScreen.resetMap();
  if (current.name !== 'ticket') bookingsScreen.releaseTicket();

  let view;
  if (state.loadFailed) view = { html: `<p class="empty">${t('readError')}</p>` };
  else if (current.name === 'trips') view = { html: tripsScreen.home() };
  else if (current.name === 'account') view = accountView();
  else if (current.name === 'missing' || !trip) view = notAvailable();
  else view = screens[current.name][0](trip, current);
  app.innerHTML = view.html;
  unmount = view.mount?.(app);
  renderSheet(current.name === 'trips' && current.sheet && !state.loadFailed ? tripsScreen.sheet(current) : null);

  // Move focus to the new screen, but not when only a query (date, filter) or the sheet changed.
  const path = current.name === 'trips' ? '/' : location.pathname;
  if (path !== shownPath && !sheet.open) {
    if (shownPath !== null) { scrollTo(0, 0); app.focus({ preventScroll: true }); }
    shownPath = path;
  }
}
setRenderer(render);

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

app.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control || state.busy) return;
  const trip = findTrip(current.params.tripId);
  const handler = screens[current.name]?.[1][control.dataset.action];
  if (trip && handler) handler(trip, control.dataset.id, control);
});

sheet.addEventListener('click', event => {
  if (event.target.closest('[data-action="close-sheet"]') && !state.busy) goBack('/');
});
sheet.addEventListener('cancel', event => {
  event.preventDefault();
  if (!state.busy) goBack('/');
});

addEventListener('popstate', render);
addEventListener('online', () => { renderHeader(); if (current.name === 'map') render(); });
addEventListener('offline', () => { renderHeader(); if (current.name === 'map') render(); });

const legacy = legacyHashTarget(location.hash);
history.replaceState({ depth: 0 }, '', legacy ?? location.pathname + location.search);
try { state.trips = await loadTrips(); } catch { state.loadFailed = true; }
render();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { state.ready = true; renderHeader(); }).catch(() => {});
}
