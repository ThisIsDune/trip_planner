// Editing dialogs carried over from the local app. Later phases replace them with routed screens (IMPLEMENTATION.md §9).
import { id, minorUnits, currencyDigits } from './model.js';
import { deleteTrip } from './storage.js';
import { labels } from './strings.js';
import { readConfirmation } from './import-booking.js';
import { connectGmail, deploymentClientId, gmailClientId, gmailConnected, loadGoogleIdentity, saveGmailClientId, searchGmail } from './gmail-import.js';
import { bookingCategories as categories, validCoordinates } from './trip-draft.js';
import { completeTask, matchingTasks } from './matching.js';
import { findPlaces } from './day-map.js';
import { state, t, tf, e, dateText, dayText, dates, today, amountValue, button, render, closeSheet, announce, persist, navigate, forgetLocal } from './ui.js';
import { href } from './router.js';
import { deleteSharedTrip, updateVersioned } from './api.js';
import { account, refreshTrip, refreshList } from './sync.js';
import { can, tripPatch, tripValues } from './sharing.js';
import { stopsOutside, tripDays } from './itinerary.js';
import { bandStart, codeFor, duplicateImport, isBandBooking, isJourney, journeyCodes, journeyTitle, myMemberId, normalizeJourney, sheetButtons, travelersOf } from './travelers.js';
import { deleteBooking, leaveBooking, deleteIdea, removeStop, saveBooking, saveIdea, saveStop, setTripDates } from './plan.js';
import { prepareFile, removeTripFiles } from './files.js';

const editor = document.querySelector('#editor');
const importer = document.querySelector('#booking-import');

const input = (label, name, value, type = 'text', attributes = '') =>
  `<label>${t(label)}<input name="${name}" type="${type}" value="${e(value)}" ${attributes}></label>`;
const notes = value => `<label>${t('notes')}<textarea name="notes" maxlength="4000">${e(value)}</textarea></label>`;
const select = (label, name, entries, selected, descriptionId) => `<label>${t(label)}<select name="${name}"${descriptionId ? ` aria-describedby="${descriptionId}"` : ''}>${entries.map(([key, text]) => `<option value="${e(key)}" ${key === selected ? 'selected' : ''}>${e(text)}</option>`).join('')}</select></label>`;
const options = keys => keys.map(key => [key, t(key)]);
const currencyOptions = () => {
  const names = new Intl.DisplayNames([state.locale], { type: 'currency' });
  return Intl.supportedValuesOf('currency').map(code => [code, code + ' · ' + names.of(code)]);
};

// deletion: { prompt, done } override the delete confirmation and the announcement after it.
export function openEditor(title, fields, onSave, onDelete, deleteLabel = 'remove', deletion = {}) {
  editor.innerHTML = `<form><div class="section-head"><div class="item-actions"><h2 id="editor-title">${t(title)}</h2>${title === 'addBooking' ? button('importBooking', 'import') : ''}</div>${button('close', 'close-editor', '', 'quiet')}</div>
    <div class="form-fields">${fields}</div><p class="error" role="alert"></p>
    <div class="form-actions">${onDelete ? button(deleteLabel, 'delete-item', '', 'danger') : ''}<div>${button('cancel', 'close-editor')}<button class="primary" type="submit">${t('save')}</button></div></div></form>`;
  const form = editor.querySelector('form');
  const run = async (operation, { deleting = false } = {}) => {
    if (state.busy) return;
    state.busy = true;
    const controls = [...form.elements].filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    try {
      await operation();
      editor.close();
      // A deleted item's sheet has nothing left to show: return to the page it was opened from.
      if (!deleting || !closeSheet()) render();
      announce(t(deleting ? deletion.done ?? 'deleted' : 'saved'));
    } catch (error) {
      // Inputs stay in the form; a conflict also shows what the other traveler saved (§4.3).
      editor.querySelector('.error').textContent = (labels[error.message] ? t(error.message) : t('saveError')) + (error.detail ? ' ' + error.detail : '');
    } finally {
      controls.forEach(control => { control.disabled = false; });
      state.busy = false;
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
    if (!state.busy && confirm(deletion.prompt ?? t(deleteLabel === 'deleteTrip' ? 'deleteTripPrompt' : 'deletePrompt'))) void run(onDelete, { deleting: deleteLabel !== 'deleteTrip' });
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

const tripFields = draft => input('title', 'title', draft.title, 'text', 'required maxlength="120"') + input('destination', 'destination', draft.destination, 'text', 'maxlength="150"') +
  `<div class="field-row">${input('start', 'start', draft.start, 'date', 'required')}${input('end', 'end', draft.end, 'date', 'required')}</div>` +
  select('currency', 'currency', currencyOptions(), draft.currency);

function linkTripDates() {
  const start = editor.querySelector('[name=start]');
  const end = editor.querySelector('[name=end]');
  start.addEventListener('change', () => { if (start.value > end.value) end.value = start.value; });
}

// Shrinking a trip previews the stops that go back to Idea Hub and asks before moving them (§6.3).
function confirmShrink(trip, start, end) {
  const outside = stopsOutside(trip, start, end);
  if (outside.length && !confirm(tf('shrinkPrompt', { n: outside.length, list: outside.slice(0, 6).map(stop => stop.title).join(', ') }))) {
    throw new Error('shrinkCancelled');
  }
  return outside.length;
}

// Shared trip: versioned writes. On a conflict the editor stays open with the input kept, shows the saved values,
// and the next save is made against the version just seen. Date changes go through set_trip_dates.
function editSharedTrip(trip) {
  let version = trip.version;
  const columns = 'id, version, title, destination, start_date, end_date, currency';
  const latest = () => account.trips.find(item => item.id === trip.id) ?? trip;
  const conflict = async () => {
    await refreshTrip(trip.id, { force: true });
    const current = latest();
    version = current.version;
    const error = new Error('editConflict');
    error.detail = tf('savedVersion', { title: current.title, dates: dates(current) });
    return error;
  };
  openEditor('editTrip', tripFields(trip), async values => {
    if (!values.title.trim()) throw new Error('invalidName');
    if (!values.start || !values.end || values.end < values.start) throw new Error('dateError');
    const current = latest();
    if (values.start !== current.start || values.end !== current.end) {
      confirmShrink(current, values.start, values.end);
      let next;
      try { next = await setTripDates({ ...current, version }, values.start, values.end); }
      catch (error) { throw new Error(error.code ?? 'saveError'); }
      if (next === null) throw await conflict();
      version = next;
    }
    const { start_date, end_date, ...patch } = tripPatch(values);
    if (Object.entries(patch).some(([key, value]) => value !== tripPatch(current)[key])) {
      try { version = (await updateVersioned('trip', trip.id, version, patch, columns)).version; }
      catch (error) {
        if (error.code !== 'editConflict') throw new Error(error.code ?? 'saveError');
        throw await conflict();
      }
    }
    await refreshTrip(trip.id, { force: true });
  }, can(trip, 'manage') ? async () => {
    try { await removeTripFiles(trip); await deleteSharedTrip(trip.id); } catch (error) { throw new Error(error.code ?? 'saveError'); }
    await refreshList();
    navigate('/', { replace: true });
  } : null, 'deleteTrip');
  linkTripDates();
}

export function editTrip(trip) {
  if (trip?.shared) return editSharedTrip(trip);
  const draft = trip ?? { id: id(), title: '', destination: '', start: today(), end: today(), currency: 'USD', budget: null, stops: [], bookings: [], expenses: [] };
  openEditor(trip ? 'editTrip' : 'newTrip', tripFields(draft),
    async values => {
      if (values.end < values.start) throw new Error('dateError');
      if (draft.expenses.some(item => item.date && (item.date < values.start || item.date > values.end))) throw new Error('datesInUse');
      let updated = confirmShrink(draft, values.start, values.end) ? await setTripDates(draft, values.start, values.end) : draft;
      if (values.currency !== draft.currency && (draft.budget != null || draft.bookings.some(item => item.cost != null) || draft.expenses.length)) {
        if (!confirm(t('currencyPrompt'))) return;
        const adjustment = 10 ** (currencyDigits(values.currency) - currencyDigits(draft.currency));
        const convert = value => value == null ? null : Math.round(value * adjustment);
        updated = { ...updated, budget: convert(draft.budget), bookings: draft.bookings.map(item => ({ ...item, cost: convert(item.cost) })), expenses: draft.expenses.map(item => ({ ...item, amount: convert(item.amount) })) };
      }
      await persist({ ...updated, ...values, title: validateName(values.title) });
      if (!trip) navigate(href('itinerary', { tripId: draft.id }), { replace: true });
    },
    trip ? async () => {
      await deleteTrip(trip);
      forgetLocal(trip.id);
      navigate('/', { replace: true });
    } : null, 'deleteTrip');
  linkTripDates();
}

const coordinates = values => {
  const hasLocation = values.latitude !== '' || values.longitude !== '';
  const latitude = values.latitude === '' ? null : Number(values.latitude);
  const longitude = values.longitude === '' ? null : Number(values.longitude);
  if (hasLocation && !validCoordinates(latitude, longitude)) throw new Error('invalidCoordinates');
  return { latitude, longitude };
};
const planError = error => new Error(error.code ?? error.message ?? 'saveError');

// Ideas: activity, city, possible day and notes. Device trips keep them as undated stops.
export function editIdea(trip, idea) {
  const days = [['', t('anyDay')], ...tripDays(trip).map(day => [day, dayText(day)])];
  openEditor(idea ? 'editIdea' : 'saveIdea',
    input('activity', 'title', idea?.title, 'text', 'required maxlength="120"') + input('city', 'city', idea?.city, 'text', 'maxlength="150"') +
    input('address', 'address', idea?.address, 'text', 'maxlength="250"') + select('possibleDay', 'suggested', days, idea?.suggested ?? '') + notes(idea?.notes) +
    `<p class="muted">${t('keepTentative')}</p>`,
    async values => {
      try { await saveIdea(trip, idea, { ...idea, ...values, title: validateName(values.title) }); } catch (error) { throw planError(error); }
    },
    idea ? async () => { try { await deleteIdea(trip, idea); } catch (error) { throw planError(error); } } : null);
}

// Add a stop to a day, or edit one. A stop's day changes through Move, so existing stops show it read-only.
export function editStop(trip, stopId, day = trip.start) {
  const stop = trip.stops.find(item => item.id === stopId);
  if (stop && !stop.date) return editIdea(trip, stop);
  if (!stop && !day) return editIdea(trip, null);
  openEditor(stop ? 'editStop' : 'addStop',
    input('title', 'title', stop?.title, 'text', 'required maxlength="120"') +
    `<div class="field-row">${stop ? `<label>${t('date')}<input value="${e(dayText(stop.date))}" disabled aria-describedby="move-hint"></label>`
      : input('date', 'date', day, 'date', `min="${trip.start}" max="${trip.end}" required`)}${input('time', 'time', stop?.time, 'time')}</div>` +
    (stop ? `<p class="muted" id="move-hint">${t('useMoveHint')}</p>` : '') +
    input('city', 'city', stop?.city, 'text', 'maxlength="150"') +
    input('address', 'address', stop?.address, 'text', 'maxlength="250"') +
    `<div class="item-actions">${button('findLocation', 'find-location')}<a class="muted" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a></div>
      <p class="muted" data-place-status role="status"></p><div class="place-results"></div>
      <details><summary>${t('mapCoordinates')}</summary><div class="field-row">${input('latitude', 'latitude', stop?.latitude, 'number', 'min="-85.051129" max="85.051129" step="any"')}${input('longitude', 'longitude', stop?.longitude, 'number', 'min="-180" max="180" step="any"')}</div></details>` + notes(stop?.notes),
    async values => {
      const date = stop?.date ?? values.date;
      if (!date || date < trip.start || date > trip.end) throw new Error('dateOutsideTrip');
      try { await saveStop(trip, stop, { ...values, ...coordinates(values), date, title: validateName(values.title) }); }
      catch (error) { throw planError(error); }
      state.days.set(trip.id, date);
    }, stop ? async () => {
      // Removing a stop keeps its bookings on the same itinerary day (§6.3).
      try { await removeStop(trip, stop); } catch (error) { throw planError(error); }
    } : null);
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

export function importBooking(trip, onImport) {
  const configuredId = gmailClientId();
  importer.innerHTML = `<div class="section-head"><h2 id="booking-import-title">${t('importBooking')}</h2>${button('close', 'close-import', '', 'quiet')}</div>
    <section class="gmail-picker" aria-labelledby="gmail-heading">
      <div class="section-head"><h3 id="gmail-heading">Gmail</h3>${button('gmailSearch', 'gmail-search', '', 'primary')}</div>
      <p class="muted">${t('gmailTripWindow')} ${e(dates(trip))}</p>
      <p class="muted" data-gmail-status role="status"></p>
      <p class="error" data-gmail-error role="alert"></p>
      <ul class="gmail-results"></ul>
      <div data-gmail-more hidden>${button('gmailMore', 'gmail-more')}</div>
      <details ${configuredId ? '' : 'open'} ${deploymentClientId() ? 'hidden' : ''}>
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
    // Any site's confirmation works; it needs at least a confirmation number or a date to be worth reviewing.
    if (!draft.reference && !draft.date) {
      error.textContent = t('importNothingFound');
      return;
    }
    if (duplicateImport(trip.bookings, draft)) {
      error.textContent = t('importDuplicate');
      return;
    }
    importer.close();
    onImport(draft);
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    apply(readConfirmation(new FormData(form).get('confirmation'), trip.currency, trip), form.querySelector('.error'));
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

// The Edit form's delete button follows the booking sheet: Delete, Remove me, or nothing for an editor off a journey
// or on a journey others share (itinerary band design, "Remove me").
function deleteAction(trip, booking, myId) {
  const action = booking ? sheetButtons(trip, booking, myId).secondary : null;
  if (action === 'removeMe') {
    return [() => leaveBooking(trip, booking, myId), 'removeMe', { prompt: tf('leaveBookingPrompt', { booking: booking.title }), done: 'removedFromBooking' }];
  }
  if (action === 'delete') return [() => deleteBooking(trip, booking), 'remove', { prompt: tf('deleteBookingPrompt', { booking: booking.title }) }];
  return [null];
}

// forTask: the to-do whose Import button started this, preselected in the match review.
export function editBooking(trip, bookingId, { startImport = false, forTask = '' } = {}) {
  const booking = trip.bookings.find(item => item.id === bookingId);
  const initial = booking;
  const shared = Boolean(trip.shared);
  let imported = false;
  let importedProvider = '';
  const linked = initial?.stopId ? 'stop:' + initial.stopId : initial?.date ? 'date' : '';
  const stops = [...trip.stops].sort((a, b) => a.date.localeCompare(b.date));
  const stopLinks = stops.map(stop => ['stop:' + stop.id, stop.title + ' (' + (stop.date ? dateText(stop.date) : t('unscheduled')) + ')']);
  // Band bookings (journeys, stays, car rentals) always show on their own dates; the other choice is a stop.
  const placements = band => band
    ? [['', t('onItsDates')], ...stopLinks.map(([key, text]) => [key, t('underStop').replace('{stop}', () => text)])]
    : [['', t('bookingsOnly')], ['date', t('showOnDay')], ...stopLinks.map(([key, text]) => [key, t('showUnderStop').replace('{stop}', () => text)])];
  const optionList = (entries, selected) => entries.map(([key, text]) => `<option value="${e(key)}" ${key === selected ? 'selected' : ''}>${e(text)}</option>`).join('');
  const myId = myMemberId(trip, account.user?.id);
  const activeMembers = shared ? (trip.members ?? []).filter(member => member.state === 'active') : [];
  const onBooking = booking ? travelersOf(trip, booking) : activeMembers.map(member => member.id);
  const kinds = [['', t('kindOther')], ['flight', t('kindFlight')], ['train', t('kindTrain')], ['ferry', t('kindFerry')], ['car_rental', t('kindCarRental')]];
  const prefill = shared && isJourney(initial) ? codeFor(trip, initial, myId) : initial?.reference;
  const files = booking?.files ?? [];
  openEditor(booking ? 'editBooking' : 'addBooking',
    (booking ? '' : '<p class="muted" data-import-summary role="status" hidden></p><div data-task-match hidden></div>') +
    input('title', 'title', initial?.title, 'text', 'required maxlength="120"') +
    `<div class="field-row">${select('category', 'category', options(categories), initial?.category)}${select('status', 'status', options(['todo', 'booked']), booking?.status ?? (imported?.reference ? 'booked' : undefined))}</div>
    <div data-kind-field hidden>${select('bookingKind', 'kind', kinds, initial?.kind ?? '')}</div>
    <div data-journey-fields hidden>${input('serviceNumber', 'number', initial?.number, 'text', 'maxlength="40"')}
    <div class="field-row">${input('departFrom', 'from', initial?.from, 'text', 'maxlength="80" autocapitalize="characters"')}${input('arriveAt', 'to', initial?.to, 'text', 'maxlength="80" autocapitalize="characters"')}</div></div>
    <div class="field-row">${input('bookingDate', 'bookingStart', initial ? bandStart(initial) : '', 'date')}${input('bookingTime', 'bookingStartTime', initial?.bookingStartTime, 'time')}</div>
    <div class="field-row">${input('bookingEndDate', 'bookingEnd', initial?.bookingEnd, 'date')}${input('bookingTime', 'bookingEndTime', initial?.bookingEndTime, 'time')}</div>
    ${select('showInItinerary', 'link', placements(isBandBooking(initial)), linked, 'itinerary-placement-help')}
    <p class="muted" id="itinerary-placement-help">${t('itineraryPlacementHelp')}</p>
    ${input('itineraryDate', 'date', initial?.date || trip.start, 'date', `min="${trip.start}" max="${trip.end}"`)}
    <div class="field-row">${input('city', 'city', initial?.city, 'text', 'maxlength="150"')}${input('partySize', 'partySize', initial?.partySize ?? '', 'number', 'min="1" max="99" step="1" inputmode="numeric"')}</div>` +
    input('reference', 'reference', prefill, 'text', 'maxlength="120"') +
    (shared ? `<fieldset class="traveler-checklist"><legend>${t('whoOnBooking')}</legend>${activeMembers.map(member =>
      `<label class="check"><input type="checkbox" name="traveler" value="${e(member.id)}" ${onBooking.includes(member.id) ? 'checked' : ''}> ${e(member.id === myId ? t('you') : member.name || t('traveler'))}</label>`).join('')}</fieldset>` : '') +
    notes(booking?.notes) +
    `<label>${t('attach')}<input name="files" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif" multiple></label>
    <p class="muted" data-file-limits>${t(shared ? 'fileLimitsShared' : 'fileLimits')}</p>` +
    files.map(file => `<label class="check"><input type="checkbox" name="remove-file" value="${file.id}"> ${t('removeFile')} · ${e(file.name)}</label>`).join(''),
    async (values, attachments, removed) => {
      if (values.bookingStart && values.bookingEnd && values.bookingEnd < values.bookingStart) throw new Error('bookingDateOrder');
      const added = [];
      for (const file of attachments) added.push(await prepareFile(file));
      const { link, date, taskId, traveler, ...data } = values;
      const travelers = shared ? [...editor.querySelectorAll('[name=traveler]:checked')].map(control => control.value) : undefined;
      if (shared && !travelers.length) throw new Error('travelerRequired');
      // Kind belongs to transport only; journey fields only to flights, trains and ferries.
      data.kind = data.category === 'transport' ? data.kind ?? '' : '';
      Object.assign(data, normalizeJourney(data));
      const journey = isJourney(data);
      if (journey && !data.title.trim()) data.title = journeyTitle(data);
      const task = imported ? trip.bookings.find(item => item.id === taskId && item.status === 'todo') : null;
      if (task && task.category !== data.category) throw new Error('taskCategoryMismatch');
      if (imported && duplicateImport(trip.bookings, data, task?.id)) throw new Error('importDuplicate');
      const existing = task ?? booking;
      const fields = { ...data, ...(importedProvider ? { provider: importedProvider } : {}), title: validateName(data.title), partySize: data.partySize ? Number(data.partySize) : null,
        stopId: link?.startsWith('stop:') ? link.slice(5) : '', date: link === 'date' ? date : '' };
      // A confirmed match completes the to-do in place: same booking ID, stop link and files (§6.4).
      const item = task ? completeTask(task, fields) : { ...booking, ...fields, id: booking?.id ?? id(), files: booking?.files ?? [] };
      const saveOptions = { added, removed };
      if (shared) {
        saveOptions.travelers = travelers;
        saveOptions.myId = myId;
        if (isJourney(item)) {
          // The reference field is the saver's own code; each traveler sees and edits only their own code and ticket.
          saveOptions.codes = journeyCodes(item, travelers, myId, added.length);
          saveOptions.fileMember = myId;
        }
      }
      await saveBooking(trip, existing, item, saveOptions);
    }, ...deleteAction(trip, booking, myId));
  // Choosing a ticket file suggests the booking is done; the traveler can still change it before saving.
  editor.querySelector('[name=files]').addEventListener('change', event => {
    if (event.target.files.length) editor.querySelector('[name=status]').value = 'booked';
  });
  if (shared) editor.querySelector('.form-fields').insertAdjacentHTML('afterbegin', `<p class="explainer-note" role="note" data-share-note>${t('sharedWithTravelers')}</p>`);
  const link = editor.querySelector('[name=link]');
  const date = editor.querySelector('[name=date]');
  const category = editor.querySelector('[name=category]');
  const bookingStart = editor.querySelector('[name=bookingStart]');
  const bookingEnd = editor.querySelector('[name=bookingEnd]');
  const kind = editor.querySelector('[name=kind]');
  const titleInput = editor.querySelector('[name=title]');
  const current = () => ({ category: category.value, kind: category.value === 'transport' ? kind.value : '' });
  const updateDateLabels = () => {
    const now = current();
    const labels = now.category === 'stay' ? ['checkInDate', 'checkOutDate'] : now.kind === 'car_rental' ? ['pickUpDate', 'returnDate']
      : isJourney(now) ? ['departsDate', now.kind === 'flight' ? 'landsDate' : 'arrivesDate'] : ['bookingDate', 'bookingEndDate'];
    bookingStart.parentElement.firstChild.textContent = t(labels[0]);
    bookingEnd.parentElement.firstChild.textContent = t(labels[1]);
  };
  // Kind, journey fields, date labels and the placement choices all follow category and kind.
  const updateKind = () => {
    if (category.value !== 'transport') kind.value = '';
    const now = current();
    editor.querySelector('[data-kind-field]').hidden = category.value !== 'transport';
    editor.querySelector('[data-journey-fields]').hidden = !isJourney(now);
    // On a shared trip a journey's code and files are the saver's own; everything else is shared with the trip.
    if (shared) {
      editor.querySelector('[data-share-note]').textContent = t(isJourney(now) ? 'sharedWithTravelersJourney' : 'sharedWithTravelers');
      editor.querySelector('[data-file-limits]').textContent = t(isJourney(now) ? 'fileLimitsPersonal' : 'fileLimitsShared');
    }
    titleInput.required = !isJourney(now);
    for (const name of ['from', 'to']) {
      const place = editor.querySelector(`[name=${name}]`);
      place.maxLength = now.kind === 'flight' ? 3 : 80;
      place.style.textTransform = now.kind === 'flight' ? 'uppercase' : '';
    }
    const band = isBandBooking(now);
    // A booking pinned to a day keeps that day as its start when it becomes a band booking.
    if (band && link.value === 'date' && !bookingStart.value) bookingStart.value = bandStart({ bookingStart: '', date: date.value }, true);
    const kept = link.value;
    const entries = placements(band);
    link.innerHTML = optionList(entries, entries.some(([key]) => key === kept) ? kept : '');
    update();
    updateDateLabels();
  };
  category.addEventListener('change', updateKind);
  kind.addEventListener('change', updateKind);
  const update = () => { date.disabled = link.value !== 'date'; date.required = !date.disabled; date.parentElement.hidden = date.disabled; };
  link.addEventListener('change', update);
  updateKind();
  editor.querySelector('[data-action="import"]')?.addEventListener('click', () => {
    importBooking(trip, draft => {
      const fields = editor.querySelector('form').elements;
      if (draft.title) fields.namedItem('title').value = draft.title;
      if (draft.category) fields.namedItem('category').value = draft.category;
      if (draft.date) bookingStart.value = draft.date;
      if (draft.endDate) bookingEnd.value = draft.endDate;
      if (draft.kind) kind.value = draft.kind;
      for (const [field, value] of [['number', draft.number], ['from', draft.from], ['to', draft.to], ['bookingStartTime', draft.startTime], ['bookingEndTime', draft.endTime]]) {
        if (value) fields.namedItem(field).value = value;
      }
      updateKind();
      if (draft.provider) importedProvider = draft.provider;
      if (draft.reference) fields.namedItem('reference').value = draft.reference;
      // A confirmation email means the booking is made, with or without a readable reference.
      fields.namedItem('status').value = 'booked';
      const taskMatch = editor.querySelector('[data-task-match]');
      const chosen = trip.bookings.find(item => item.id === forTask && item.status === 'todo');
      const candidates = matchingTasks(trip, draft);
      if (chosen && !candidates.includes(chosen)) candidates.unshift(chosen);
      taskMatch.hidden = !candidates.length;
      taskMatch.innerHTML = candidates.length ? select('completeTask', 'taskId', [['', t('separateBooking')], ...candidates.map(task => {
        const stop = trip.stops.find(item => item.id === task.stopId);
        const day = stop?.date || task.date || task.bookingStart;
        return [task.id, [task.title, day ? dateText(day) : '', stop?.city].filter(Boolean).join(' · ')];
      })]) + `<p class="muted">${t('completeTaskHelp')}</p>` : '';
      // A chosen to-do keeps its own placement in the itinerary; show that rather than the confirmation's date.
      const useTask = taskId => {
        const task = trip.bookings.find(item => item.id === taskId);
        if (!task) return;
        fields.namedItem('status').value = 'booked';
        link.value = task.stopId ? 'stop:' + task.stopId : task.date ? 'date' : '';
        if (task.date) date.value = task.date;
        update();
      };
      const matchSelect = taskMatch.querySelector('select');
      matchSelect?.addEventListener('change', event => useTask(event.target.value));
      const messages = [t('reviewHelp')];
      if (draft.foreignPrice) {
        messages.push(t('importForeignPrice').replace('{price}', draft.foreignPrice).replace('{currency}', trip.currency));
      }
      if (draft.date >= trip.start && draft.date <= trip.end) {
        link.value = isBandBooking(current()) ? '' : 'date';
        date.value = draft.date;
        update();
      } else if (draft.date) {
        messages.push(t('importOutsideDates').replace('{date}', dateText(draft.date)));
      }
      imported = true;
      if (chosen && matchSelect) { matchSelect.value = chosen.id; useTask(chosen.id); }
      const summary = editor.querySelector('[data-import-summary]');
      summary.hidden = false;
      summary.textContent = messages.join(' ');
      editor.querySelector('[name=title]').focus();
    });
  });
  if (startImport) editor.querySelector('[data-action="import"]')?.click();
}

