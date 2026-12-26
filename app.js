import { id, totals, minorUnits, currencyDigits, wholeSharePercent, shareBasisPoints, bookingShare } from './model.js';
import { loadTrips, loadFile, saveTrip, deleteTrip } from './storage.js';
import { labels } from './strings.js';
import { readConfirmation } from './import-booking.js';
import { connectGmail, gmailClientId, gmailConnected, loadGoogleIdentity, saveGmailClientId, searchGmail } from './gmail-import.js';
import { bookingCategories, matchingTasks, readTripDraft, tripFromDraft, validCoordinates } from './trip-draft.js';
import { findPlaces, isLocated, mountDayMap } from './day-map.js';

const app = document.querySelector('#app');
const editor = document.querySelector('#editor');
const importer = document.querySelector('#booking-import');
const viewer = document.querySelector('#ticket');
const language = document.querySelector('#language');
const notice = document.querySelector('#notice');
const categories = bookingCategories;
const tabs = ['itinerary', 'bookings', 'budget'];
let locale = 'en';
try { if (localStorage.getItem('trip-language') === 'zh-Hans') locale = 'zh-Hans'; } catch {}
let trips = [];
let ready = false;
let loadFailed = false;
let bookingFilter = 'all';
let noticeTimeout;
let busy = false;
let objectURL;
let unmountMap;
const itineraryDays = new Map();

const t = key => labels[key][locale === 'en' ? 0 : 1];
const e = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const today = () => new Date().toLocaleDateString('sv-SE');
const dateText = value => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
const dates = trip => trip.start === trip.end ? dateText(trip.start) : dateText(trip.start) + ' – ' + dateText(trip.end);
const money = (trip, value) => new Intl.NumberFormat(locale, { style: 'currency', currency: trip.currency }).format(value / 10 ** currencyDigits(trip.currency));
const amountValue = (trip, value) => value == null ? '' : (value / 10 ** currencyDigits(trip.currency)).toFixed(currencyDigits(trip.currency));
const shareText = booking => new Intl.NumberFormat(locale, { style: 'percent' }).format(wholeSharePercent(booking) / 100);
const button = (label, action, value = '', style = '') => `<button type="button" class="${style}" data-action="${action}" data-id="${e(value)}">${t(label)}</button>`;
const tripHref = (trip, tab = 'itinerary') => '#trip/' + trip.id + '/' + tab;
const route = () => location.hash.slice(1).split('/');
const activeTrip = () => trips.find(item => item.id === route()[1]);
const currentTab = () => tabs.includes(route()[2]) ? route()[2] : 'itinerary';
const formatTime = value => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date('2000-01-01T' + value + ':00Z'));

function announce(message) {
  window.clearTimeout(noticeTimeout);
  notice.textContent = message;
  notice.classList.toggle('visible', Boolean(message));
  noticeTimeout = window.setTimeout(() => notice.classList.remove('visible'), 4200);
}

function renderHeader() {
  document.documentElement.lang = locale;
  document.title = t('brand');
  document.querySelector('#brand').textContent = t('brand');
  document.querySelector('#language-label').textContent = t('language');
  const offline = document.querySelector('#offline');
  offline.textContent = navigator.onLine ? (ready ? t('offlineReady') : '') : t('offline');
  language.value = locale;
}

function render() {
  unmountMap?.();
  unmountMap = undefined;
  renderHeader();
  if (loadFailed) {
    app.innerHTML = `<p class="empty">${t('readError')}</p>`;
    return;
  }
  const trip = activeTrip();
  app.innerHTML = trip ? tripView(trip) : hub();
  const map = app.querySelector('[data-day-map]');
  if (map) unmountMap = mountDayMap(map, trip.stops.filter(stop => stop.date === map.dataset.dayMap), t);
}

function hub() {
  return `<section class="hub-hero"><div><h1>${t('trips')}</h1><p>${t('intro')}</p></div><div class="item-actions">${button('importTrip', 'import-trip')}${button('newTrip', 'trip', '', 'primary')}</div></section>
  ${trips.length ? `<ul class="trip-list">${[...trips].sort((a, b) => a.start.localeCompare(b.start)).map(trip => `
  <li><a class="trip-card" href="${tripHref(trip)}"><span class="trip-date">${e(dates(trip))}</span><span class="trip-name">${e(trip.title)}</span>
  ${trip.destination ? `<span class="muted">${e(trip.destination)}</span>` : ''}<span class="trip-arrow" aria-hidden="true">↗</span></a></li>`).join('')}</ul>`
  : `<div class="empty hub-empty"><span class="empty-mark" aria-hidden="true">✦</span><h2>${t('emptyTrips')}</h2><p>${t('startTrip')}</p></div>`}`;
}

function tripView(trip) {
  const tab = currentTab();
  const summary = totals(trip);
  const booked = trip.bookings.filter(booking => booking.status === 'booked').length;
  return `<a class="back" href="#">‹ ${t('trips')}</a>
    <div class="trip-hero"><div><p class="trip-date">${e(dates(trip))}</p><h1>${e(trip.title)}</h1>${trip.destination ? `<p>${e(trip.destination)}</p>` : ''}</div>
    ${button('editTrip', 'trip', trip.id)}</div>
    <nav class="tabs" aria-label="${t('tripDetails')}">${tabs.map(key => `<a href="${tripHref(trip, key)}" ${tab === key ? 'aria-current="page"' : ''}>${t(key)}</a>`).join('')}</nav>
    <div class="trip-layout"><section class="panel">${tab === 'itinerary' ? itinerary(trip) : tab === 'bookings' ? bookings(trip) : budget(trip)}</section>
    <aside class="rail"><a href="${tripHref(trip, 'bookings')}" class="summary"><span>${t('bookings')}</span><strong>${booked} <small>/ ${trip.bookings.length}</small></strong><span>${t('booked')}</span></a>
    <a href="${tripHref(trip, 'budget')}" class="summary"><span>${t(summary.remaining === null ? 'total' : summary.remaining < 0 ? 'over' : 'remaining')}</span><strong>${money(trip, summary.remaining === null ? summary.total : Math.abs(summary.remaining))}</strong></a></aside></div>`;
}

function itinerary(trip) {
  const days = [...new Set([...trip.stops.map(stop => stop.date), ...trip.bookings.map(booking => booking.date)].filter(Boolean))].sort();
  if (!days.length) days.push(trip.start);
  if (trip.stops.some(stop => !stop.date)) days.push('');
  const requestedDay = itineraryDays.get(trip.id);
  const day = days.includes(requestedDay) ? requestedDay : days[0];
  const stops = trip.stops.filter(stop => (stop.date || '') === day);
  const cities = [...new Set(stops.map(stop => stop.city).filter(Boolean))].join(' · ');
  return `<div class="section-head"><h2>${t('itinerary')}</h2>${button('addStop', 'stop-day', day, 'primary')}</div>
    <div class="filters day-picker" role="group" aria-label="${t('itineraryDate')}">${days.map(value =>
      `<button type="button" data-action="day" data-id="${e(value)}" aria-pressed="${value === day}">${value ? dateText(value) : t('unscheduled')}</button>`).join('')}</div>
    <section class="day"><div class="day-title"><div><h3>${day ? dateText(day) : t('unscheduled')}</h3>${cities ? `<p class="muted">${e(cities)}</p>` : ''}</div></div>
      ${day ? trip.bookings.filter(booking => booking.date === day).map(booking => bookingRow(booking, trip, false)).join('') : ''}
      <div class="day-workspace">
        ${day && stops.length ? `<div class="day-map" role="group" aria-label="${t('dayMap')}" data-day-map="${e(day)}"></div>` : ''}
        ${stops.length ? `<ol class="day-stops">${stops.map((stop, index) => `<li><article tabindex="-1" data-stop-card="${e(stop.id)}">
          <div class="stop-card-head">
            ${day && isLocated(stop) ? `<button type="button" class="stop-number" data-action="map-stop" data-id="${e(stop.id)}" aria-pressed="false" aria-label="${e(t('showOnMap') + ' ' + stop.title)}">${index + 1}</button>`
              : day ? `<span class="stop-number">${index + 1}</span>` : ''}
            <div>${stop.time ? `<span class="muted">${e(formatTime(stop.time))}</span>` : ''}<h4>${e(stop.title)}</h4></div>
            ${button('edit', 'stop', stop.id, 'quiet')}
          </div>
          ${stop.address ? `<p class="muted">${e(stop.address)}</p>` : ''}
          ${day && !isLocated(stop) ? button('setLocation', 'stop', stop.id, 'quiet') : ''}
          ${stop.notes ? `<p class="notes">${e(stop.notes)}</p>` : ''}
          ${trip.bookings.filter(booking => booking.stopId === stop.id).map(booking => bookingRow(booking, trip, false)).join('')}
          ${stops.length > 1 ? `<div class="move">${index ? button('moveUp', 'move-up', stop.id, 'quiet') : ''}${index < stops.length - 1 ? button('moveDown', 'move-down', stop.id, 'quiet') : ''}</div>` : ''}
        </article></li>`).join('')}</ol>` : `<p class="empty">${t('noStops')}</p>`}
      </div></section>`;
}

function bookingRow(booking, trip, full) {
  const status = booking.status === 'booked' ? 'booked' : 'todo';
  const stop = trip.stops.find(item => item.id === booking.stopId);
  const bookingDates = [booking.bookingStart, booking.bookingEnd].filter(Boolean).map(dateText).join(' – ');
  return `<article class="booking ${full ? '' : 'embedded'}"><div class="item-head"><div><span class="muted">${t(booking.category)}</span><h4>${e(booking.title)}</h4></div><span class="status ${status}">${t(status)}</span></div>
  ${bookingDates ? `<p>${t(booking.category === 'stay' ? 'stayDates' : 'bookingDates')} <strong>${e(bookingDates)}</strong></p>` : ''}
  ${full && (stop || booking.date) ? `<p class="muted">${t('itinerary')} · ${stop ? e(stop.title) + ' · ' + (stop.date ? dateText(stop.date) : t('unscheduled')) : dateText(booking.date)}</p>` : ''}
  ${booking.reference ? `<p class="notes"><span class="muted">${t('reference')}</span> ${e(booking.reference)}</p>` : ''}
  ${booking.notes ? `<p class="notes">${e(booking.notes)}</p>` : ''}
  ${full && booking.cost != null ? `<p class="amount">${money(trip, bookingShare(booking))}${wholeSharePercent(booking) !== 100 ? ` <span class="muted">${t('yourShare')} · ${shareText(booking)} · ${t('bookingTotal')} ${money(trip, booking.cost)}</span>` : ''}</p>` : ''}
  <div class="item-actions">${booking.files.map(file => `<button type="button" data-action="file" data-id="${e(file.id)}" class="ticket-button"><span aria-hidden="true">▤</span> ${t('openFile')}<small>${e(file.name)}</small></button>`).join('')}
  ${full ? button(status === 'booked' ? 'markTodo' : 'markBooked', 'toggle', booking.id) + button('edit', 'booking', booking.id, 'quiet') + button('remove', 'delete-booking', booking.id, 'quiet danger') : ''}</div></article>`;
}

function bookings(trip) {
  const shown = trip.bookings.filter(item => bookingFilter === 'all' || item.status === bookingFilter);
  return `<div class="section-head"><h2>${t('bookings')}</h2>${button('addBooking', 'booking', '', 'primary')}</div>
  <div class="filters">${['all', 'todo', 'booked'].map(filter => `<button type="button" data-action="filter" data-id="${filter}" aria-pressed="${bookingFilter === filter}">${t(filter)}</button>`).join('')}</div>
  ${shown.map(item => bookingRow(item, trip, true)).join('') || `<p class="empty">${t(trip.bookings.length ? 'none' : 'noBookings')}</p>`}`;
}

function budget(trip) {
  const sum = totals(trip);
  const rows = [...trip.bookings.filter(item => item.cost != null).map(item => ({ ...item, booking: true, amount: bookingShare(item) })), ...trip.expenses];
  return `<div class="section-head"><h2>${t('budget')}</h2><div class="item-actions">${button('setBudget', 'set-budget')}${button('addExpense', 'expense', '', 'primary')}</div></div>
  <div class="budget-total"><div><span>${t(sum.remaining === null ? 'total' : sum.remaining < 0 ? 'over' : 'remaining')}</span><strong>${money(trip, sum.remaining === null ? sum.total : Math.abs(sum.remaining))}</strong></div>
  <span>${trip.budget == null ? t('noBudget') : t('budget') + ' ' + money(trip, trip.budget)}</span></div>
  <dl class="budget-breakdown"><div><dt>${t('bookingCosts')}</dt><dd>${money(trip, sum.bookings)}</dd></div><div><dt>${t('otherExpenses')}</dt><dd>${money(trip, sum.expenses)}</dd></div><div><dt>${t('total')}</dt><dd>${money(trip, sum.total)}</dd></div></dl>
  ${rows.length ? `<ul class="expense-list">${rows.map(item => `<li><div><strong>${e(item.title)}</strong><span class="muted">${item.booking ? t('fromBooking') + ' · ' + t(item.status) : e(dateText(item.date) + (item.category ? ' · ' + item.category : ''))}</span></div><span class="amount">${money(trip, item.amount)}</span>${button('edit', item.booking ? 'booking' : 'expense', item.id, 'quiet')}</li>`).join('')}</ul>`
  : `<p class="empty">${t('noExpenses')}</p>`}`;
}

const input = (label, name, value, type = 'text', attributes = '') =>
  `<label>${t(label)}<input name="${name}" type="${type}" value="${e(value)}" ${attributes}></label>`;
const notes = value => `<label>${t('notes')}<textarea name="notes" maxlength="4000">${e(value)}</textarea></label>`;
const select = (label, name, entries, selected, descriptionId) => `<label>${t(label)}<select name="${name}"${descriptionId ? ` aria-describedby="${descriptionId}"` : ''}>${entries.map(([key, text]) => `<option value="${e(key)}" ${key === selected ? 'selected' : ''}>${e(text)}</option>`).join('')}</select></label>`;
const options = keys => keys.map(key => [key, t(key)]);
const currencyOptions = () => {
  const names = new Intl.DisplayNames([locale], { type: 'currency' });
  return Intl.supportedValuesOf('currency').map(code => [code, code + ' · ' + names.of(code)]);
};

function openEditor(title, fields, onSave, onDelete, deleteLabel = 'remove') {
  editor.innerHTML = `<form><div class="section-head"><div class="item-actions"><h2 id="editor-title">${t(title)}</h2>${title === 'addBooking' ? button('importBooking', 'import') : ''}</div>${button('close', 'close-editor', '', 'quiet')}</div>
    <div class="form-fields">${fields}</div><p class="error" role="alert"></p>
    <div class="form-actions">${onDelete ? button(deleteLabel, 'delete-item', '', 'danger') : ''}<div>${button('cancel', 'close-editor')}<button class="primary" type="submit">${t('save')}</button></div></div></form>`;
  const form = editor.querySelector('form');
  const run = async operation => {
    if (busy) return;
    busy = true;
    const controls = [...form.elements].filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    try {
      await operation();
      editor.close();
      render();
      announce(t('saved'));
    } catch (error) {
      editor.querySelector('.error').textContent = labels[error.message] ? t(error.message) : t('saveError');
    } finally {
      controls.forEach(control => { control.disabled = false; });
      busy = false;
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const files = [...(form.elements.namedItem('files')?.files ?? [])];
    const removed = [...form.querySelectorAll('[name="remove-file"]:checked')].map(control => control.value);
    void run(() => onSave(values, files, removed));
  });
  editor.querySelector('[data-action="delete-item"]')?.addEventListener('click', () => {
    if (!busy && confirm(t(deleteLabel === 'deleteTrip' ? 'deleteTripPrompt' : 'deletePrompt'))) void run(onDelete);
  });
  editor.querySelectorAll('[data-action="close-editor"]').forEach(control => control.addEventListener('click', () => editor.close()));
  editor.showModal();
}

function validateName(value) {
  if (!value.trim()) throw new Error('invalidName');
  return value.trim();
}

function parseAmount(value, trip) {
  try { return minorUnits(value, trip.currency); } catch { throw new Error('amountError'); }
}

async function persist(trip, changes) {
  await saveTrip(trip, changes);
  trips = [...trips.filter(item => item.id !== trip.id), trip];
}

function importTrip() {
  editor.innerHTML = `<div class="section-head"><h2 id="editor-title">${t('importTrip')}</h2>${button('close', 'close-editor', '', 'quiet')}</div>
    <form class="form-fields">
      <p class="muted">${t('tripDraftHelp')}</p>
      <label>${t('tripDraftFile')}<input type="file" accept=".json,application/json,text/plain"></label>
      <label>${t('tripDraftText')}<textarea name="draft" rows="7" maxlength="2000000" required></textarea></label>
      <p class="error" role="alert"></p>
      <div data-draft-preview></div>
      <div class="form-actions"><div>${button('cancel', 'close-editor')}<button type="submit" class="primary">${t('previewTrip')}</button></div></div>
    </form>`;
  const form = editor.querySelector('form');
  const source = form.elements.namedItem('draft');
  const file = form.querySelector('[type="file"]');
  const error = form.querySelector('.error');
  const preview = form.querySelector('[data-draft-preview]');
  const submit = form.querySelector('[type="submit"]');
  let draft;
  const reset = () => {
    draft = undefined;
    preview.replaceChildren();
    error.textContent = '';
    submit.textContent = t('previewTrip');
  };
  source.addEventListener('input', reset);
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    reset();
    if (selected.size > 2000000) { error.textContent = t('tripDraftTooLarge'); return; }
    try {
      const text = await selected.text();
      if (file.files[0] === selected && source.isConnected) source.value = text;
    } catch { if (source.isConnected) error.textContent = t('tripDraftFileError'); }
  });
  editor.querySelectorAll('[data-action="close-editor"]').forEach(control => {
    control.addEventListener('click', () => { if (!busy) editor.close(); });
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    if (!draft) {
      try { draft = readTripDraft(source.value); }
      catch (cause) {
        error.textContent = t('tripDraftInvalid').replace('{field}', () => cause.message);
        return;
      }
      error.textContent = '';
      const grouped = new Map();
      for (const stop of draft.stops) {
        const group = grouped.get(stop.date) ?? [];
        group.push(stop);
        grouped.set(stop.date, group);
      }
      const groups = [...grouped].sort(([a], [b]) => (a || '9999').localeCompare(b || '9999'));
      preview.innerHTML = `<section class="draft-preview"><h3>${e(draft.title)}</h3>
        <p>${e([draft.destination, dates(draft), draft.currency].filter(Boolean).join(' · '))}</p>
        ${groups.map(([day, stops]) => `<h4>${day ? dateText(day) : t('unscheduled')}</h4>
          <ol>${stops.map(stop => `<li>${e([stop.time, stop.title, stop.city].filter(Boolean).join(' · '))}
            ${stop.notes ? `<div class="muted">${e(stop.notes)}</div>` : ''}${stop.address ? `<div class="muted">${e(stop.address)}</div>` : ''}</li>`).join('')}</ol>`).join('')}
        ${draft.bookingTasks.length ? `<h4>${t('bookingTasks')}</h4><ul>${draft.bookingTasks.map(task => {
          const stop = draft.stops.find(item => item.ref === task.stopRef);
          const placement = stop?.title || (task.date ? dateText(task.date) : '');
          return `<li>${e(task.title)} <span class="muted">${e([t(task.category), placement].filter(Boolean).join(' · '))}</span></li>`;
        }).join('')}</ul>` : ''}</section>`;
      submit.textContent = t('createTrip');
      preview.scrollIntoView({ block: 'nearest' });
      return;
    }
    const trip = tripFromDraft(draft);
    busy = true;
    const controls = [...form.elements];
    controls.forEach(control => { control.disabled = true; });
    try {
      await persist(trip);
      editor.close();
      location.hash = tripHref(trip);
      announce(t('saved'));
    } catch { error.textContent = t('saveError'); }
    finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
    }
  });
  editor.showModal();
}

function editTrip(trip) {
  const draft = trip ?? { id: id(), title: '', destination: '', start: today(), end: today(), currency: 'USD', budget: null, stops: [], bookings: [], expenses: [] };
  openEditor(trip ? 'editTrip' : 'newTrip',
    input('title', 'title', draft.title, 'text', 'required maxlength="120"') + input('destination', 'destination', draft.destination, 'text', 'maxlength="150"') +
    `<div class="field-row">${input('start', 'start', draft.start, 'date', 'required')}${input('end', 'end', draft.end, 'date', 'required')}</div>` +
    select('currency', 'currency', currencyOptions(), draft.currency),
    async values => {
      if (values.end < values.start) throw new Error('dateError');
      if ([...draft.stops, ...draft.bookings, ...draft.expenses].some(item => item.date && (item.date < values.start || item.date > values.end))) throw new Error('datesInUse');
      let updated = draft;
      if (values.currency !== draft.currency && (draft.budget != null || draft.bookings.some(item => item.cost != null) || draft.expenses.length)) {
        if (!confirm(t('currencyPrompt'))) return;
        const adjustment = 10 ** (currencyDigits(values.currency) - currencyDigits(draft.currency));
        const convert = value => value == null ? null : Math.round(value * adjustment);
        updated = { ...draft, budget: convert(draft.budget), bookings: draft.bookings.map(item => ({ ...item, cost: convert(item.cost) })), expenses: draft.expenses.map(item => ({ ...item, amount: convert(item.amount) })) };
      }
      await persist({ ...updated, ...values, title: validateName(values.title) });
      if (!trip) location.hash = tripHref(draft);
    },
    trip ? async () => {
      await deleteTrip(trip);
      trips = trips.filter(item => item.id !== trip.id);
      location.hash = '';
    } : null, 'deleteTrip');
  const start = editor.querySelector('[name=start]');
  const end = editor.querySelector('[name=end]');
  start.addEventListener('change', () => { if (start.value > end.value) end.value = start.value; });
}

function editStop(trip, stopId, day = trip.start) {
  const stop = trip.stops.find(item => item.id === stopId);
  openEditor(stop ? 'editStop' : 'addStop',
    input('title', 'title', stop?.title, 'text', 'required maxlength="120"') +
    `<div class="field-row">${input('date', 'date', stop?.date ?? day, 'date', `min="${trip.start}" max="${trip.end}"`)}${input('time', 'time', stop?.time, 'time')}</div>` +
    input('city', 'city', stop?.city, 'text', 'maxlength="150"') +
    input('address', 'address', stop?.address, 'text', 'maxlength="250"') +
    `<div class="item-actions">${button('findLocation', 'find-location')}<a class="muted" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a></div>
      <p class="muted" data-place-status role="status"></p><div class="place-results"></div>
      <details><summary>${t('mapCoordinates')}</summary><div class="field-row">${input('latitude', 'latitude', stop?.latitude, 'number', 'min="-85.051129" max="85.051129" step="any"')}${input('longitude', 'longitude', stop?.longitude, 'number', 'min="-180" max="180" step="any"')}</div></details>` + notes(stop?.notes),
    async values => {
      const hasLocation = values.latitude !== '' || values.longitude !== '';
      const latitude = values.latitude === '' ? null : Number(values.latitude);
      const longitude = values.longitude === '' ? null : Number(values.longitude);
      if (hasLocation && !validCoordinates(latitude, longitude)) throw new Error('invalidCoordinates');
      const item = { ...values, latitude, longitude, id: stop?.id ?? id(), title: validateName(values.title) };
      const stops = stop?.date === item.date ? trip.stops.map(old => old.id === item.id ? item : old) : [...trip.stops.filter(old => old.id !== item.id), item];
      await persist({ ...trip, stops });
      itineraryDays.set(trip.id, item.date);
    }, stop ? () => persist({ ...trip, stops: trip.stops.filter(item => item.id !== stop.id), bookings: trip.bookings.map(item => item.stopId === stop.id ? { ...item, stopId: '' } : item) }) : null);
  const form = editor.querySelector('form');
  const search = form.querySelector('[data-action="find-location"]');
  const status = form.querySelector('[data-place-status]');
  const results = form.querySelector('.place-results');
  const controller = new AbortController();
  editor.addEventListener('close', () => controller.abort(), { once: true });
  search.addEventListener('click', async () => {
    const query = [form.elements.address.value.trim() || form.elements.title.value.trim(), form.elements.city.value.trim()].filter(Boolean).join(', ');
    if (!query) { status.textContent = t('placeQuery'); return; }
    search.disabled = true;
    status.textContent = t('placeSearching');
    results.replaceChildren();
    try {
      const places = await findPlaces(query, controller.signal);
      if (controller.signal.aborted) return;
      status.textContent = t(places.length ? 'placeChoose' : 'placeNone');
      for (const place of places) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.textContent = place.label;
        choice.addEventListener('click', () => {
          form.elements.address.value = place.label.slice(0, 250);
          form.elements.latitude.value = place.latitude;
          form.elements.longitude.value = place.longitude;
          status.textContent = t('placeSelected');
          results.replaceChildren();
          search.focus();
        });
        results.append(choice);
      }
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = t(error.message === 'placeWait' ? 'placeWait' : 'placeFailed');
    } finally { search.disabled = false; }
  });
}

function importBooking(trip, onImport) {
  const configuredId = gmailClientId();
  importer.innerHTML = `<div class="section-head"><h2 id="booking-import-title">${t('importBooking')}</h2>${button('close', 'close-import', '', 'quiet')}</div>
    <section class="gmail-picker" aria-labelledby="gmail-heading">
      <div class="section-head"><h3 id="gmail-heading">Gmail</h3>${button('gmailSearch', 'gmail-search', '', 'primary')}</div>
      <p class="muted">${t('gmailTripWindow')} ${e(dates(trip))}</p>
      <p class="muted" data-gmail-status role="status"></p>
      <p class="error" data-gmail-error role="alert"></p>
      <ul class="gmail-results"></ul>
      <div data-gmail-more hidden>${button('gmailMore', 'gmail-more')}</div>
      <details ${configuredId ? '' : 'open'}>
        <summary>${t('gmailSetup')}</summary>
        <form data-gmail-setup class="form-fields">
          <label>${t('gmailClientId')}<input name="clientId" required value="${e(configuredId)}" autocomplete="off" spellcheck="false"></label>
          <p class="muted">${t('gmailSetupHint')}</p>
          <div><button type="submit">${t('save')}</button></div>
        </form>
      </details>
    </section>
    <details class="paste-import"><summary>${t('pasteConfirmation')}</summary><form data-paste-import>
    <div class="form-fields"><label>${t('importEmail')}<textarea name="confirmation" rows="8" required maxlength="60000" autofocus placeholder="${t('importHelp')}"></textarea></label></div>
    <p class="error" role="alert"></p>
    <div class="form-actions"><div><button class="primary" type="submit">${t('reviewImport')}</button></div></div></form></details>`;
  const form = importer.querySelector('[data-paste-import]');
  const apply = (draft, error) => {
    if (!draft.provider) {
      error.textContent = t('importProviderError');
      return;
    }
    if (duplicateReference(trip, draft.reference)) {
      error.textContent = t('importDuplicate');
      return;
    }
    importer.close();
    onImport(draft);
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    apply(readConfirmation(new FormData(form).get('confirmation'), trip.currency), form.querySelector('.error'));
  });
  importer.querySelector('[data-action="close-import"]').addEventListener('click', () => importer.close());
  setupGmailPicker(trip, apply);
  importer.showModal();
}

function setupGmailPicker(trip, apply) {
  const setup = importer.querySelector('[data-gmail-setup]');
  const search = importer.querySelector('[data-action="gmail-search"]');
  const more = importer.querySelector('[data-gmail-more]');
  const moreButton = more.querySelector('button');
  const list = importer.querySelector('.gmail-results');
  const status = importer.querySelector('[data-gmail-status]');
  const error = importer.querySelector('[data-gmail-error]');
  const controller = new AbortController();
  const { signal } = controller;
  let authorization;
  let working = false;
  let nextPage = '';
  importer.addEventListener('close', () => controller.abort(), { once: true });

  function showError(cause) {
    error.textContent = t(Object.hasOwn(labels, cause.message) ? cause.message : 'gmailRequestFailed');
  }

  function updateSearch() {
    search.disabled = working;
    moreButton.disabled = working;
    search.textContent = t(gmailConnected() ? 'gmailSearch' : 'gmailConnect');
  }

  async function perform(message, operation) {
    if (working || signal.aborted) return;
    working = true;
    updateSearch();
    error.textContent = '';
    status.textContent = t(message);
    try { await operation(); }
    catch (cause) {
      if (!signal.aborted) {
        status.textContent = '';
        showError(cause);
      }
    } finally {
      working = false;
      if (!signal.aborted) updateSearch();
    }
  }

  async function prepare() {
    if (!gmailClientId()) {
      status.textContent = t('gmailSetupHint');
      return;
    }
    await perform('gmailLoading', async () => {
      authorization = await loadGoogleIdentity();
      if (signal.aborted) return;
      status.textContent = '';
      if (gmailConnected()) {
        status.textContent = t('gmailSearching');
        await find();
      }
    });
  }

  async function find(pageToken = '') {
    if (!pageToken) {
      list.replaceChildren();
      more.hidden = true;
    }
    let page = await searchGmail(trip, pageToken, signal);
    for (let scanned = 1; scanned < 3 && !page.messages.length && page.nextPage && !signal.aborted; scanned++) {
      page = await searchGmail(trip, page.nextPage, signal);
    }
    if (signal.aborted) return;
    for (const message of page.messages) {
      const item = document.createElement('li');
      const choice = document.createElement('button');
      choice.type = 'button';
      const title = document.createElement('strong');
      title.textContent = message.subject || t('gmailNoSubject');
      const detail = document.createElement('span');
      detail.className = 'muted';
      const reservationDates = [message.draft.date, message.draft.endDate].filter(Boolean).map(dateText).join(' – ');
      detail.textContent = [reservationDates, message.from].filter(Boolean).join(' · ');
      choice.append(title, detail);
      choice.addEventListener('click', () => {
        if (!working) apply(message.draft, error);
      });
      item.append(choice);
      list.append(item);
    }
    nextPage = page.nextPage;
    more.hidden = !nextPage;
    if (page.messages.length) status.textContent = t('gmailChoose');
    else if (nextPage) status.textContent = t('gmailNoMatchesYet');
    else status.textContent = t(list.children.length ? 'gmailNoMoreMatches' : 'gmailNoResults');
  }

  function searchMail(pageToken) {
    if (!authorization) {
      void prepare();
      return;
    }
    void perform(pageToken ? 'gmailSearchingOlder' : 'gmailSearching', async () => {
      if (!gmailConnected()) await connectGmail(authorization, gmailClientId());
      if (!signal.aborted) await find(pageToken);
    });
  }

  setup.addEventListener('submit', event => {
    event.preventDefault();
    if (working) return;
    try {
      saveGmailClientId(setup.elements.namedItem('clientId').value.trim());
      setup.closest('details').open = false;
      list.replaceChildren();
      more.hidden = true;
      void prepare();
    } catch (cause) { showError(cause); }
  });
  search.addEventListener('click', () => {
    if (!gmailClientId()) {
      setup.closest('details').open = true;
      setup.elements.namedItem('clientId').focus();
      return;
    }
    searchMail('');
  });
  moreButton.addEventListener('click', () => searchMail(nextPage));
  updateSearch();
  void prepare();
}

function duplicateReference(trip, reference) {
  const normalized = reference.trim().toLowerCase();
  return Boolean(normalized) && trip.bookings.some(item => item.reference?.trim().toLowerCase() === normalized);
}

function editBooking(trip, bookingId) {
  const booking = trip.bookings.find(item => item.id === bookingId);
  const initial = booking;
  let imported = false;
  const linked = initial?.stopId ? 'stop:' + initial.stopId : initial?.date ? 'date' : '';
  const stops = [...trip.stops].sort((a, b) => a.date.localeCompare(b.date));
  const links = [
    ['', t('bookingsOnly')],
    ['date', t('showOnDay')],
    ...stops.map(stop => ['stop:' + stop.id, t('showUnderStop').replace('{stop}', () => stop.title) + ' (' + (stop.date ? dateText(stop.date) : t('unscheduled')) + ')'])
  ];
  const files = booking?.files ?? [];
  openEditor(booking ? 'editBooking' : 'addBooking',
    (booking ? '' : '<p class="muted" data-import-summary role="status" hidden></p><div data-task-match hidden></div>') +
    input('title', 'title', initial?.title, 'text', 'required maxlength="120"') +
    `<div class="field-row">${select('category', 'category', options(categories), initial?.category)}${select('status', 'status', options(['todo', 'booked']), booking?.status ?? (imported?.reference ? 'booked' : undefined))}</div>
    <div class="field-row">${input('bookingDate', 'bookingStart', initial?.bookingStart, 'date')}${input('bookingEndDate', 'bookingEnd', initial?.bookingEnd, 'date')}</div>
    ${select('showInItinerary', 'link', links, linked, 'itinerary-placement-help')}
    <p class="muted" id="itinerary-placement-help">${t('itineraryPlacementHelp')}</p>
    ${input('itineraryDate', 'date', initial?.date || trip.start, 'date', `min="${trip.start}" max="${trip.end}"`)}` +
    `<div class="field-row">${input('cost', 'cost', amountValue(trip, initial?.cost), 'text', 'inputmode="decimal"')}${input('sharePercent', 'share', wholeSharePercent(initial), 'number', 'required min="0" max="100" step="1" inputmode="numeric"')}</div>` +
    `<p class="muted">${t('shareHelp')}</p>` +
    input('reference', 'reference', initial?.reference, 'text', 'maxlength="160"') +
    notes(booking?.notes) +
    `<label>${t('attach')}<input name="files" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" multiple></label>` +
    files.map(file => `<label class="check"><input type="checkbox" name="remove-file" value="${file.id}"> ${t('removeFile')} · ${e(file.name)}</label>`).join(''),
    async (values, attachments, removed) => {
      if (values.bookingStart && values.bookingEnd && values.bookingEnd < values.bookingStart) throw new Error('bookingDateOrder');
      const added = attachments.map(file => {
        const type = file.type || ({ pdf: 'application/pdf', png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webp: 'image/webp' })[file.name.split('.').pop().toLowerCase()];
        if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(type)) throw new Error('fileTypeError');
        if (file.size > 25 * 1024 * 1024) throw new Error('fileSizeError');
        return { id: id(), name: file.name, type, blob: new Blob([file], { type }) };
      });
      const { link, date, share, taskId, ...data } = values;
      const task = imported ? trip.bookings.find(item => item.id === taskId && item.status === 'todo') : null;
      if (task && task.category !== data.category) throw new Error('taskCategoryMismatch');
      const existing = task ?? booking;
      let bookingShareValue;
      try { bookingShareValue = shareBasisPoints(share); } catch { throw new Error('shareError'); }
      if (imported && duplicateReference(trip, data.reference)) {
        throw new Error('importDuplicate');
      }
      const item = { ...existing, ...data, id: existing?.id ?? id(), title: validateName(data.title), cost: parseAmount(data.cost, trip), share: bookingShareValue,
        notes: task?.notes ? [task.notes, data.notes].filter(Boolean).join('\n').slice(0, 4000) : data.notes,
        stopId: task ? task.stopId : link?.startsWith('stop:') ? link.slice(5) : '',
        date: task ? task.date : link === 'date' ? date : '',
        files: [...(task?.files ?? files).filter(file => !removed.includes(file.id)), ...added.map(({ id, name, type }) => ({ id, name, type }))] };
      const records = existing ? trip.bookings.map(old => old.id === item.id ? item : old) : [...trip.bookings, item];
      await persist({ ...trip, bookings: records }, { files: added, remove: removed });
      if (imported) bookingFilter = 'all';
    });
  const link = editor.querySelector('[name=link]');
  const date = editor.querySelector('[name=date]');
  const category = editor.querySelector('[name=category]');
  const bookingStart = editor.querySelector('[name=bookingStart]');
  const bookingEnd = editor.querySelector('[name=bookingEnd]');
  const updateDateLabels = () => {
    const stay = category.value === 'stay';
    bookingStart.parentElement.firstChild.textContent = t(stay ? 'checkInDate' : 'bookingDate');
    bookingEnd.parentElement.firstChild.textContent = t(stay ? 'checkOutDate' : 'bookingEndDate');
  };
  category.addEventListener('change', updateDateLabels);
  updateDateLabels();
  const update = () => { date.disabled = link.value !== 'date'; date.required = !date.disabled; date.parentElement.hidden = date.disabled; };
  link.addEventListener('change', update);
  update();
  editor.querySelector('[data-action="import"]')?.addEventListener('click', () => {
    importBooking(trip, draft => {
      const fields = editor.querySelector('form').elements;
      if (draft.title) fields.namedItem('title').value = draft.title;
      if (draft.category) fields.namedItem('category').value = draft.category;
      if (draft.date) bookingStart.value = draft.date;
      if (draft.endDate) bookingEnd.value = draft.endDate;
      updateDateLabels();
      if (draft.cost != null) fields.namedItem('cost').value = amountValue(trip, draft.cost);
      if (draft.reference) {
        fields.namedItem('reference').value = draft.reference;
        fields.namedItem('status').value = 'booked';
      }
      const taskMatch = editor.querySelector('[data-task-match]');
      const candidates = matchingTasks(trip, draft);
      taskMatch.hidden = !candidates.length;
      taskMatch.innerHTML = candidates.length ? select('completeTask', 'taskId', [['', t('separateBooking')], ...candidates.map(task => {
        const stop = trip.stops.find(item => item.id === task.stopId);
        const day = stop?.date || task.date || task.bookingStart;
        return [task.id, [task.title, day ? dateText(day) : '', stop?.city].filter(Boolean).join(' · ')];
      })]) + `<p class="muted">${t('completeTaskHelp')}</p>` : '';
      taskMatch.querySelector('select')?.addEventListener('change', event => {
        if (event.target.value) fields.namedItem('status').value = 'booked';
      });
      const messages = [t('reviewHelp')];
      if (draft.foreignPrice) {
        messages.push(t('importForeignPrice').replace('{price}', draft.foreignPrice).replace('{currency}', trip.currency));
      }
      if (draft.date >= trip.start && draft.date <= trip.end) {
        link.value = 'date';
        date.value = draft.date;
        update();
      } else if (draft.date) {
        messages.push(t('importOutsideDates').replace('{date}', dateText(draft.date)));
      }
      imported = true;
      const summary = editor.querySelector('[data-import-summary]');
      summary.hidden = false;
      summary.textContent = messages.join(' ');
      editor.querySelector('[name=title]').focus();
    });
  });
}

function editExpense(trip, expenseId) {
  const expense = trip.expenses.find(item => item.id === expenseId);
  openEditor(expense ? 'editExpense' : 'addExpense',
    input('title', 'title', expense?.title, 'text', 'required maxlength="120"') +
    input('amount', 'amount', amountValue(trip, expense?.amount), 'text', 'required inputmode="decimal"') +
    input('date', 'date', expense?.date ?? trip.start, 'date', 'required') +
    input('category', 'category', expense?.category, 'text', 'maxlength="120"'),
    async values => {
      const item = { ...values, id: expense?.id ?? id(), title: validateName(values.title), amount: parseAmount(values.amount, trip) };
      await persist({ ...trip, expenses: expense ? trip.expenses.map(old => old.id === item.id ? item : old) : [...trip.expenses, item] });
    }, expense ? () => persist({ ...trip, expenses: trip.expenses.filter(item => item.id !== expense.id) }) : null);
}

async function openTicket(trip, fileId) {
  const metadata = trip.bookings.flatMap(booking => booking.files).find(file => file.id === fileId);
  if (!metadata || viewer.open) return;
  const file = await loadFile(fileId);
  if (!file || viewer.open) throw new Error('fileError');
  objectURL = URL.createObjectURL(file.blob);
  viewer.innerHTML = `<div class="section-head"><h2 id="ticket-title">${e(file.name)}</h2><form method="dialog"><button>${t('close')}</button></form></div>
  ${file.type.startsWith('image/') ? `<img src="${objectURL}" alt="${e(file.name)}">` : `<iframe src="${objectURL}" title="${e(file.name)}"></iframe>`}
  <a class="button" href="${objectURL}" download="${e(file.name)}">${t('saveFile')}</a>`;
  viewer.showModal();
}

async function quickEdit(trip, action, entityId) {
  if (busy) return;
  busy = true;
  try {
    if (action === 'delete-booking') {
      const booking = trip.bookings.find(item => item.id === entityId);
      if (!booking || !confirm(t('deleteBookingPrompt').replace('{booking}', () => booking.title))) return;
      await persist({ ...trip, bookings: trip.bookings.filter(item => item.id !== entityId) },
        { remove: booking.files.map(file => file.id) });
      render();
      announce(t('bookingDeleted'));
      app.querySelector('[data-action="booking"][data-id=""]')?.focus();
      return;
    }
    if (action === 'toggle') {
      await persist({ ...trip, bookings: trip.bookings.map(item => item.id === entityId ? { ...item, status: item.status === 'booked' ? 'todo' : 'booked' } : item) });
    } else {
      const stops = [...trip.stops];
      const index = stops.findIndex(item => item.id === entityId);
      const siblings = stops.filter(item => item.date === stops[index].date);
      const position = siblings.findIndex(item => item.id === entityId);
      const sibling = siblings[position + (action === 'move-up' ? -1 : 1)];
      if (!sibling) return;
      const neighbor = stops.indexOf(sibling);
      [stops[index], stops[neighbor]] = [stops[neighbor], stops[index]];
      await persist({ ...trip, stops });
    }
    render();
    announce(t('saved'));
    [...app.querySelectorAll('[data-action]')].find(control => control.dataset.id === entityId && control.dataset.action === action)?.focus();
  } catch { announce(t('saveError')); }
  finally { busy = false; }
}

app.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control || busy) return;
  const { action, id: entityId } = control.dataset;
  const trip = activeTrip();
  if (action === 'trip') editTrip(trip);
  else if (action === 'import-trip') importTrip();
  else if (!trip) announce(t('missingRecord'));
  else if (action === 'day') {
    itineraryDays.set(trip.id, entityId);
    render();
    app.querySelector('.day-picker [aria-pressed="true"]')?.focus();
  }
  else if (action === 'map-stop') {
    const card = [...app.querySelectorAll('[data-stop-card]')].find(item => item.dataset.stopCard === entityId);
    for (const item of app.querySelectorAll('[data-stop-card]')) item.classList.toggle('selected', item === card);
    for (const marker of app.querySelectorAll('[data-action="map-stop"]')) marker.setAttribute('aria-pressed', String(marker.dataset.id === entityId));
    if (control.classList.contains('map-pin')) {
      card?.scrollIntoView({ block: 'nearest' });
      card?.focus({ preventScroll: true });
    }
  }
  else if (action === 'stop') editStop(trip, entityId);
  else if (action === 'stop-day') editStop(trip, '', entityId);
  else if (action === 'booking') editBooking(trip, entityId);
  else if (action === 'expense') editExpense(trip, entityId);
  else if (action === 'set-budget') openEditor('setBudget', input('budget', 'budget', amountValue(trip, trip.budget), 'text', 'inputmode="decimal"'),
    values => persist({ ...trip, budget: parseAmount(values.budget, trip) }));
  else if (action === 'file') void openTicket(trip, entityId).catch(() => announce(t('fileError')));
  else if (action === 'filter') { bookingFilter = entityId; render(); app.querySelector('[aria-pressed=true]')?.focus(); }
  else void quickEdit(trip, action, entityId);
});

editor.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
viewer.addEventListener('close', () => {
  viewer.replaceChildren();
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
});
language.addEventListener('change', () => {
  locale = language.value;
  try { localStorage.setItem('trip-language', locale); } catch { announce(t('saveError')); }
  render();
});
document.querySelector('#home').addEventListener('click', () => { location.hash = ''; });
addEventListener('hashchange', () => { bookingFilter = 'all'; render(); app.focus(); });
addEventListener('online', renderHeader);
addEventListener('offline', renderHeader);
try { trips = await loadTrips(); } catch { loadFailed = true; }
render();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => { ready = true; renderHeader(); }).catch(() => {});
}
