// Shared state, formatting and navigation for the shell and screens.
import { labels } from './strings.js';
import { saveTrip } from './storage.js';
import { currencyDigits } from './model.js';
import { clockText } from './times.js';
import { localToday } from './countdown.js';
import { account } from './sync.js';
import { resolveAvatar, avatarSvg } from './avatars.js';

let savedLocale = 'en';
try { if (localStorage.getItem('trip-language') === 'zh-Hans') savedLocale = 'zh-Hans'; } catch {}

export const state = {
  trips: [], // Device trips followed by the account's shared trips; see mergeTrips.
  local: [],
  locale: savedLocale,
  ready: false,
  loadFailed: false,
  days: new Map(),
  busy: false
};

export const t = key => labels[key]?.[state.locale === 'en' ? 0 : 1] ?? key;
export const tf = (key, values) => t(key).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
export const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const today = () => localToday();

const utc = value => new Date(value + 'T00:00:00Z');
export const dateText = value => new Intl.DateTimeFormat(state.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(utc(value));
export const dayText = value => new Intl.DateTimeFormat(state.locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(utc(value));
export const weekday = value => new Intl.DateTimeFormat(state.locale, { weekday: 'short', timeZone: 'UTC' }).format(utc(value));
export const dayOfMonth = value => String(Number(value.slice(8, 10)));
export const dates = trip => trip.start === trip.end ? dateText(trip.start) : dateText(trip.start) + ' – ' + dateText(trip.end);
export const formatTime = value => clockText(value, state.locale);
export const money = (trip, value) => new Intl.NumberFormat(state.locale, { style: 'currency', currency: trip.currency }).format(value / 10 ** currencyDigits(trip.currency));
export const amountValue = (trip, value) => value == null ? '' : (value / 10 ** currencyDigits(trip.currency)).toFixed(currencyDigits(trip.currency));

export const button = (label, action, value = '', style = '') =>
  `<button type="button" class="${style}" data-action="${action}" data-id="${e(value)}">${t(label)}</button>`;

export const findTrip = tripId => state.trips.find(trip => trip.id === tripId);

let renderer = () => {};
export const setRenderer = fn => { renderer = fn; };
export const render = () => renderer();
// Closes the open sheet and returns to the page under it (set by app.js). Returns false when no sheet is open.
let sheetCloser = () => false;
export const setSheetCloser = fn => { sheetCloser = fn; };
export const closeSheet = () => sheetCloser();

// History entries carry a depth so in-app Back can return to the previous screen,
// and deep links (depth 0) fall back to a sensible parent instead of leaving the app.
export function navigate(url, { replace = false } = {}) {
  const depth = history.state?.depth ?? 0;
  if (replace) history.replaceState({ depth }, '', url);
  else history.pushState({ depth: depth + 1 }, '', url);
  render();
}

export function goBack(fallback) {
  if ((history.state?.depth ?? 0) > 0) history.back();
  else navigate(fallback, { replace: true });
}

const notice = () => document.querySelector('#notice');
let noticeTimeout;
export function announce(message) {
  clearTimeout(noticeTimeout);
  notice().textContent = message;
  notice().classList.toggle('visible', Boolean(message));
  noticeTimeout = setTimeout(() => notice().classList.remove('visible'), 4200);
}

export const mergeTrips = () => { state.trips = [...state.local, ...account.trips]; };

// Saves a trip stored only on this device. Shared trips are written through api.js instead.
export async function persist(trip, changes) {
  if (trip.shared) throw new Error('sharedLater');
  await saveTrip(trip, changes);
  state.local = [...state.local.filter(item => item.id !== trip.id), trip];
  mergeTrips();
}

export function forgetLocal(tripId) {
  state.local = state.local.filter(item => item.id !== tripId);
  mergeTrips();
}

export function setLocale(locale) {
  state.locale = locale;
  try { localStorage.setItem('trip-language', locale); } catch { announce(t('saveError')); }
}

// Icons from the design's bottom bar (24px grid, stroked).
const iconPaths = {
  itinerary: 'M3 4v16M7 5h14M7 12h14M7 19h14',
  bookings: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 5v14',
  ideas: 'M9 18h6M10 21h4M9 15a7 7 0 1 1 6 0',
  expenses: 'M2 4h20v16H2zM22 9h-8v6h8'
};
export const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;

// A person's face: { userId, avatar, name } (a trip member, or the signed-in user). Your own face follows the
// choice made in Account right away; anyone else shows their pick or their default. With no user id it's a letter.
export function avatar(person = {}) {
  const mine = person.userId && person.userId === account.user?.id;
  const key = resolveAvatar(mine && account.avatar !== undefined ? account.avatar : person.avatar, person.userId);
  if (key) return `<span class="avatar art" aria-hidden="true">${avatarSvg(key)}</span>`;
  return `<span class="avatar" aria-hidden="true">${e([...(person.name || '?')][0].toUpperCase())}</span>`;
}

export const sheetHead = (title, subtitle = '') => `<div class="sheet-head"><div><h2 id="sheet-title">${title}</h2>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div>
  <button type="button" class="icon-button" data-action="close-sheet" aria-label="${t('close')}">×</button></div>`;
