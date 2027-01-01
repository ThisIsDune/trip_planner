// Editing dialogs carried over from the local app. Later phases replace them with routed screens (IMPLEMENTATION.md §9).
import { id, minorUnits, DEFAULT_CURRENCY } from './model.js';
import { deleteTrip } from './storage.js';
import { labels } from './strings.js';
import { readEmail } from './email-import.js';
import { connectGmail, deploymentClientId, fetchAttachment, gmailClientId, gmailConnected, loadGoogleIdentity, saveGmailClientId, searchGmail } from './gmail-import.js';
import { validCoordinates } from './trip-draft.js';
import { BOOKING_KINDS, ONE_DAY_KINDS, bookingIcon, columnsFor, kindOf, placeOn, placeText, toneOf, townOf } from './booking-kinds.js';
import { completeTask, matchingTasks } from './matching.js';
import { findPlaces } from './day-map.js';
import { state, t, tf, e, findTrip, dateText, dayText, dates, today, amountValue, button, render, closeSheet, announce, persist, navigate, forgetLocal, avatar } from './ui.js';
import { href } from './router.js';
import { deleteSharedTrip, updateVersioned } from './api.js';
import { account, refreshTrip, refreshList } from './sync.js';
import { can, tripPatch, tripValues } from './sharing.js';
import { stopsOutside, tripDays } from './itinerary.js';
import { bandStart, codeFor, duplicateImport, isJourney, journeyCodes, journeyTitle, myMemberId, normalizeJourney, travelersOf } from './travelers.js';
import { deleteIdea, removeStop, saveBooking, saveIdea, saveStop, setTripDates } from './plan.js';
import { prepareFile, removeTripFiles } from './files.js';
import { bookingOpening, deviceZone, openingTimeText } from './booking-opening.js';
import { resolveWallTime } from './zones.js';

// The words each Train/ferry/bus option puts on the form's labels.
const RAIL_WORDS = {
  train: { number: 'trainNumber', from: 'fromStation', to: 'toStation', who: 'who_train' },
  ferry: { number: 'ferryNumber', from: 'fromPort', to: 'toPort', who: 'who_ferry' },
  bus: { number: 'busNumber', from: 'fromStop', to: 'toStop', who: 'who_bus' }
};

const editor = document.querySelector('#editor');
const importer = document.querySelector('#booking-import');

const input = (label, name, value, type = 'text', attributes = '') =>
  `<label>${t(label)}<input name="${name}" type="${type}" value="${e(value)}" ${attributes}></label>`;
const notes = value => `<label>${t('notes')}<textarea name="notes" maxlength="4000">${e(value)}</textarea></label>`;
const select = (label, name, entries, selected, descriptionId) => `<label>${t(label)}<select name="${name}"${descriptionId ? ` aria-describedby="${descriptionId}"` : ''}>${entries.map(([key, text]) => `<option value="${e(key)}" ${key === selected ? 'selected' : ''}>${e(text)}</option>`).join('')}</select></label>`;
const options = keys => keys.map(key => [key, t(key)]);

// deletion: { prompt, done } override the delete confirmation and the announcement after it.
// closeButton: false leaves out the header's Close, so Cancel is the only way out (bookings tab, decision 3).
export function openEditor(title, fields, onSave, onDelete, deleteLabel = 'remove', deletion = {}, { closeButton = true } = {}) {
  editor.innerHTML = `<form><div class="section-head"><div class="item-actions"><h2 id="editor-title">${t(title)}</h2></div>${closeButton ? button('close', 'close-editor', '', 'quiet') : ''}</div>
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
  // The kind picker opens a form in the same dialog.
  if (!editor.open) editor.showModal();
}

function validateName(value) {
  if (!value.trim()) throw new Error('invalidName');
  return value.trim();
}

function parseAmount(value, trip) {
  try { return minorUnits(value, trip.currency); } catch { throw new Error('amountError'); }
}

const tripFields = draft => input('title', 'title', draft.title, 'text', 'required maxlength="120"') + input('destination', 'destination', draft.destination, 'text', 'maxlength="150"') +
  `<div class="field-row">${input('start', 'start', draft.start, 'date', 'required')}${input('end', 'end', draft.end, 'date', 'required')}</div>`;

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
  const draft = trip ?? { id: id(), title: '', destination: '', start: today(), end: today(), currency: DEFAULT_CURRENCY, budget: null, stops: [], bookings: [], expenses: [] };
  openEditor(trip ? 'editTrip' : 'newTrip', tripFields(draft),
    async values => {
      if (values.end < values.start) throw new Error('dateError');
      if (draft.expenses.some(item => item.date && (item.date < values.start || item.date > values.end))) throw new Error('datesInUse');
      const updated = confirmShrink(draft, values.start, values.end) ? await setTripDates(draft, values.start, values.end) : draft;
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
    const text = new FormData(form).get('confirmation');
    apply(readEmail({ text }, trip.currency, trip) ?? {}, form.querySelector('.error'));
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

// Bookings: + Booking picks a kind first, then opens that kind's form (design/bookings-tab-decisions.md 4, 6, 12).
// Edit opens the same form, filled in. Forms end with Cancel and Save; Delete is only on the details sheet (decision 3).
// From email reads a confirmation and opens the form for the kind it found.
export function editBooking(trip, bookingId, { startImport = false, forTask = '' } = {}) {
  const booking = trip.bookings.find(item => item.id === bookingId);
  if (booking) return bookingForm(trip, kindOf(booking), { booking });
  if (startImport) return importInto(trip, forTask);
  pickKind(trip);
}

const importInto = (trip, forTask = '') => importBooking(trip, draft => bookingForm(trip, kindOf(draft), { draft, forTask }));

function pickKind(trip) {
  const tile = (key, label, extra = '') => `<button type="button" class="kind-option${extra}" data-kind="${key}">
    <span class="category-tile ${key === 'email' ? 'other' : toneOf(key)}" aria-hidden="true">${bookingIcon(key)}</span><span>${t(label)}</span></button>`;
  editor.innerHTML = `<div class="kind-picker"><div class="section-head"><h2 id="editor-title">${t('newBooking')}</h2></div>
    <p class="muted">${t('whatDidYouBook')}</p>
    <div class="category-grid kind-grid">${BOOKING_KINDS.map(kind => tile(kind, 'kindTile_' + kind)).join('')}${tile('email', 'fromEmail', ' email')}</div>
    <p class="muted">${t('fromEmailHelp')}</p>
    <div class="form-actions"><div><button type="button" data-action="close-editor">${t('cancel')}</button></div></div></div>`;
  editor.querySelectorAll('[data-kind]').forEach(control => control.addEventListener('click', () => {
    const kind = control.dataset.kind;
    if (kind !== 'email') return bookingForm(trip, kind);
    editor.close();
    importInto(trip);
  }));
  editor.querySelector('[data-action="close-editor"]').addEventListener('click', () => editor.close());
  if (!editor.open) editor.showModal();
}

// A rental's street addresses and booking site go in the notes, since the car form has no field for them, and so
// does a stay's or venue's phone number.
function draftNotes(draft) {
  const { pickUpAddress: pick = '', returnAddress: back = '', bookedVia = '', phone = '' } = draft;
  return [
    pick && back && pick !== back ? tf('notePickUp', { address: pick }) + '\n' + tf('noteReturn', { address: back })
      : pick || back ? tf('notePickUpAndReturn', { address: pick || back }) : '',
    bookedVia ? tf('noteBookedVia', { site: bookedVia }) : '',
    phone ? tf('notePhone', { phone }) : ''
  ].filter(Boolean).join('\n');
}

// The form's starting values from a confirmation: dates, times, places and the code; Booked, since it was confirmed.
function fromDraft(draft) {
  return {
    ...columnsFor(kindOf(draft), draft.kind), title: draft.title ?? '', status: 'booked', reference: draft.reference ?? '', provider: draft.provider ?? '',
    bookingStart: draft.date ?? '', bookingEnd: draft.endDate ?? '', bookingStartTime: draft.startTime ?? '', bookingEndTime: draft.endTime ?? '',
    number: draft.number ?? '', from: draft.from ?? '', to: draft.to ?? '', address: draft.address ?? '', notes: draftNotes(draft), files: []
  };
}

const field = (label, name, value, type = 'text', attributes = '', help = '') =>
  `<label>${t(label)}<input name="${name}" type="${type}" value="${e(value)}" ${attributes}>${help ? `<small class="muted">${help}</small>` : ''}</label>`;
const pair = (a, b) => `<div class="field-row">${a}${b}</div>`;

function openingFields(booking, todo) {
  const local = booking.opensAtLocal ?? '';
  const zoneHint = `maxlength="64" list="venue-zones" spellcheck="false" autocomplete="off" placeholder="${e(deviceZone())}"`;
  const zones = new Set([deviceZone(), 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]);
  return `<fieldset class="form-fields" data-opening ${todo ? '' : 'hidden disabled'}>
    <legend>${t('bookingOpens')}</legend>
    ${pair(field('openingDate', 'openingDate', local.slice(0, 10), 'date'), field('openingTime', 'openingTime', local.slice(11, 16), 'time'))}
    ${field('openingZone', 'openingZone', booking.opensZone ?? '', 'text', zoneHint)}
    <datalist id="venue-zones">${[...zones].map(zone => `<option value="${e(zone)}"></option>`).join('')}</datalist>
    <div data-opening-choice hidden>${select('openingOccurrence', 'openingChoice', [], '')}</div>
    <p class="hint" data-opening-preview role="status" hidden></p>
  </fieldset>`;
}

function mountOpening(form, booking) {
  const group = form.querySelector('[data-opening]');
  const choices = group.querySelector('[data-opening-choice]');
  const choice = form.elements.namedItem('openingChoice');
  const preview = group.querySelector('[data-opening-preview]');
  let previousKey = '';
  const saved = Date.parse(booking.opensAt);
  const update = () => {
    const value = name => form.elements.namedItem(name).value;
    const date = value('openingDate');
    const time = value('openingTime');
    const zone = value('openingZone').trim();
    const local = `${date}T${time}`;
    const key = `${local}|${zone}`;
    const { status, instants } = resolveWallTime(local, zone);
    const selected = previousKey === key ? Date.parse(choice.value)
      : !previousKey && local === booking.opensAtLocal?.slice(0, 16) && zone === booking.opensZone ? saved : NaN;
    previousKey = key;
    choices.hidden = status !== 'overlap';
    if (status === 'overlap') {
      const offset = new Intl.DateTimeFormat(state.locale, { timeZone: zone, timeZoneName: 'longOffset' });
      choice.replaceChildren(new Option(t('openingPick'), ''), ...instants.map((instant, index) => {
        const name = offset.formatToParts(new Date(instant)).find(part => part.type === 'timeZoneName').value;
        return new Option(tf(index === 0 ? 'openingFirst' : 'openingSecond', { offset: name }), instant);
      }));
      choice.value = instants.find(instant => Date.parse(instant) === selected) ?? '';
    } else {
      choice.replaceChildren();
    }
    preview.hidden = !(date || time || zone);
    try {
      const { opensAt } = bookingOpening({ date, time, zone, choice: choice.value });
      preview.textContent = opensAt ? tf('openingYourTime', { time: openingTimeText(opensAt, deviceZone(), state.locale) }) : '';
    } catch (error) {
      preview.textContent = t(error.message);
    }
  };
  group.addEventListener('input', update);
  group.addEventListener('change', update);
  update();
}

// The face toggles for who's on a booking (decisions 7 and 10). Only people who have joined the trip are listed;
// inviting happens from the People page, not from a booking.
function whoField(trip, kind, initial, myId, label) {
  const active = trip.shared ? (trip.members ?? []).filter(member => member.state === 'active') : [];
  const chosen = initial?.id ? travelersOf(trip, initial) : active.map(member => member.id);
  const nameOf = member => member.id === myId ? t('you') : member.name || t('traveler');
  const face = member => avatar({ ...member, name: member.id === myId ? account.user?.user_metadata?.full_name || t('you') : member.name });
  const toggles = trip.shared
    ? active.map(member => `<label class="face-toggle"><input type="checkbox" name="traveler" value="${e(member.id)}" ${chosen.includes(member.id) ? 'checked' : ''}
        ${active.length === 1 ? 'disabled' : ''}>${face(member)}<span>${e(nameOf(member))}</span></label>`).join('')
    : `<span class="face-toggle on">${avatar({ userId: account.user?.id, name: account.user?.user_metadata?.full_name || t('you') })}<span>${t('you')}</span></span>`;
  const alone = !trip.shared || active.length < 2;
  const help = alone ? t('inviteHelpBooking') : isJourney(columnsFor(kind)) ? t('whoHelpJourney') : t('whoToggleHelp');
  return `<fieldset class="who-field"><legend data-who-label>${t(label)}</legend><div class="face-toggles">${toggles}</div><small class="muted">${help}</small></fieldset>`;
}

// One form per kind (design/bookings-tab.html, "One form per kind"). booking: the booking being edited; draft: an
// imported confirmation; forTask: the to-do whose Import started this, preselected in the match review.
function bookingForm(trip, kind, { booking = null, draft = null, forTask = '', importedBookingIds = [] } = {}) {
  const shared = Boolean(trip.shared);
  const myId = myMemberId(trip, account.user?.id);
  // Made once per form, so a retry after a failed save finds the row the first try inserted instead of adding another.
  const newId = booking?.id ?? id();
  const initial = booking ?? (draft ? fromDraft(draft) : { ...columnsFor(kind), status: 'booked', files: [] });
  const journey = kind === 'flight' || kind === 'rail';
  const rail = kind === 'rail' ? (['ferry', 'bus'].includes(initial.kind) ? initial.kind : 'train') : '';
  const oneDay = ONE_DAY_KINDS.includes(kind);
  const start = initial.bookingStart || (oneDay ? initial.date || trip.stops.find(stop => stop.id === initial.stopId)?.date || '' : bandStart(initial));
  const code = shared && journey && booking ? codeFor(trip, booking, myId) : initial.reference ?? '';
  const files = booking?.files ?? [];
  const emailAttachments = draft?.attachments ?? [];
  const status = initial.status === 'todo' ? 'todo' : 'booked';
  let imported = Boolean(draft);
  let pickedCity = '';
  const whoKey = kind === 'rail' ? 'who_' + rail : 'who_' + kind;

  const statusField = `<fieldset class="segmented"><legend class="sr">${t('status')}</legend>${['todo', 'booked'].map(value =>
    `<label><input type="radio" name="status" value="${value}" ${status === value ? 'checked' : ''}><span>${t(value)}</span></label>`).join('')}</fieldset>`;
  const railSwitch = kind === 'rail' ? `<fieldset class="segmented"><legend class="sr">${t('bookingKind')}</legend>${['train', 'ferry', 'bus'].map(value =>
    `<label><input type="radio" name="kind" value="${value}" ${rail === value ? 'checked' : ''}><span>${t({ train: 'kindTrain', ferry: 'kindFerry', bus: 'kindBus' }[value])}</span></label>`).join('')}</fieldset>` : '';
  const times = (dateLabel, timeLabel, dateName, timeName, dateValue, timeValue, required = '') =>
    pair(field(dateLabel, dateName, dateValue, 'date', required), field(timeLabel, timeName, timeValue, 'time'));
  const placeList = id => `<datalist id="${id}"></datalist>`;

  const parts = {
    flight: () => field('flightNumber', 'number', initial.number, 'text', 'required maxlength="40" autocapitalize="characters" placeholder="BA 2584"')
      + pair(field('fromAirport', 'from', initial.from, 'text', 'maxlength="3" autocapitalize="characters" class="code" placeholder="LHR"'),
        field('toAirport', 'to', initial.to, 'text', 'maxlength="3" autocapitalize="characters" class="code" placeholder="VCE"'))
      + times('departureDate', 'departureTime', 'bookingStart', 'bookingStartTime', start, initial.bookingStartTime)
      + times('landingDate', 'landingTime', 'bookingEnd', 'bookingEndTime', initial.bookingEnd, initial.bookingEndTime)
      + `<p class="muted shows-as" data-shows-as></p>`,
    rail: () => railSwitch + field(RAIL_WORDS[rail].number, 'number', initial.number, 'text', 'required maxlength="40"')
      + pair(field(RAIL_WORDS[rail].from, 'from', initial.from, 'text', 'maxlength="80"'),
        field(RAIL_WORDS[rail].to, 'to', initial.to, 'text', 'maxlength="80"'))
      + times('departureDate', 'departureTime', 'bookingStart', 'bookingStartTime', start, initial.bookingStartTime)
      + times('arrivalDate', 'arrivalTime', 'bookingEnd', 'bookingEndTime', initial.bookingEnd, initial.bookingEndTime),
    car: () => field('rentalCompany', 'provider', initial.provider, 'text', 'maxlength="120" placeholder="Budget"')
      + times('pickUpDate', 'pickUpTime', 'bookingStart', 'bookingStartTime', start, initial.bookingStartTime)
      + times('returnDate', 'returnTime', 'bookingEnd', 'bookingEndTime', initial.bookingEnd, initial.bookingEndTime)
      + field('pickUpPlace', 'from', initial.from, 'text', 'maxlength="80" list="car-places"') + placeList('car-places')
      // Returned where it was picked up unless the box is unticked; a blank return place means the same place.
      + `<label class="check"><input type="checkbox" name="sameReturn" ${!initial.to || initial.to === initial.from ? 'checked' : ''}> ${t('sameAsPickUp')}</label>`
      + `<div data-return-place>${field('returnPlace', 'to', initial.to === initial.from ? '' : initial.to, 'text', 'maxlength="80" list="car-places"')}</div>`,
    stay: () => field('title', 'title', initial.title, 'text', 'required maxlength="120"')
      + `<label>${t('stayAddress')}<input name="address" value="${e(initial.address)}" maxlength="250" autocomplete="off" aria-describedby="address-help">
        <small class="muted" id="address-help" data-address-status>${t('addressHelp')}</small></label><div class="place-results" data-address-results></div>`
      + times('checkInDate', 'checkInTime', 'bookingStart', 'bookingStartTime', start, initial.bookingStartTime)
      + times('checkOutDate', 'checkOutTime', 'bookingEnd', 'bookingEndTime', initial.bookingEnd, initial.bookingEndTime),
    oneDay: () => field('title', 'title', initial.title, 'text', 'required maxlength="120"')
      + times('date', 'time', 'bookingStart', 'bookingStartTime', start, initial.bookingStartTime)
      + (kind === 'restaurant' ? '' : initial.bookingEnd
        ? field('endDate', 'bookingEnd', initial.bookingEnd, 'date')
        : `<button type="button" class="quiet add-end" data-add-end>${t('addEndDate')}</button><div data-end hidden>${field('endDate', 'bookingEnd', '', 'date')}</div>`)
      + field('place', 'place', placeText(trip, initial), 'text', `maxlength="250" list="stop-places" placeholder="${e(t('placeHint'))}"`) + placeList('stop-places')
  };
  const fileKind = kind === 'rail' ? 'rail' : kind;
  const referenceLabel = shared && journey ? 'yourConfirmationCode' : 'confirmationNumber';
  const booked = (shared && journey ? `<p class="explainer-note" role="note">${t('personalNote_' + (kind === 'flight' ? 'flight' : 'rail'))}</p>` : '')
    + field(referenceLabel, 'reference', code, 'text', `maxlength="120" placeholder="${e(t('optional'))}"`)
    + `<label>${t('file_' + fileKind)}<input name="files" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif" multiple>
      <small class="muted">${t(shared ? (journey ? 'fileLimitsPersonal' : 'fileLimitsShared') : 'fileLimits')}</small></label>`
    + files.map(file => `<label class="check"><input type="checkbox" name="remove-file" value="${file.id}"> ${t('removeFile')} · ${e(file.name)}</label>`).join('')
    + (emailAttachments.length ? `<fieldset><legend>${t('emailFiles')}</legend>${emailAttachments.map(({ name, offer }, index) =>
      `<label class="check"><input type="checkbox" name="email-file" value="${index}" ${offer ? 'checked' : ''}> ${e(name)}</label>`).join('')}</fieldset>` : '');

  const fields = (booking ? '' : '<p class="muted" data-import-summary role="status" hidden></p><div data-task-match hidden></div>')
    + statusField + (oneDay ? parts.oneDay() : parts[kind]())
    + openingFields(initial, status === 'todo')
    + whoField(trip, kind, booking, myId, whoKey)
    + `<div data-booked-only>${booked}</div><p class="hint" data-booked-hint hidden>${t('hiddenUntilBooked')}</p>`
    + notes(initial.notes);

  openEditor((booking ? 'editKind_' : 'newKind_') + kind, fields, async (values, attachments, removed) => {
    if (values.bookingStart && values.bookingEnd && values.bookingEnd < values.bookingStart) throw new Error('bookingDateOrder');
    if (values.status === 'booked' && !values.bookingStart) throw new Error('bookingDateRequired');
    const added = [];
    for (const file of attachments) added.push(await prepareFile(file));
    const { taskId, traveler, place, openingDate, openingTime, openingZone, openingChoice, ...data } = values;
    delete data['email-file'];
    if (data.status === 'todo' && (openingDate || openingTime || openingZone || initial.opensAtLocal)) {
      Object.assign(data, bookingOpening({ date: openingDate, time: openingTime, zone: openingZone, choice: openingChoice }));
    }
    Object.assign(data, columnsFor(kind, values.kind));
    // Fields this kind's form doesn't ask for keep what the booking or the confirmation had.
    if (!('provider' in values)) data.provider = initial.provider ?? '';
    const travelers = shared ? [...editor.querySelectorAll('[name=traveler]:checked')].map(control => control.value) : undefined;
    if (shared && !travelers.length) throw new Error('travelerRequired');
    Object.assign(data, normalizeJourney(data));
    if (journey) data.title = journeyTitle(data) || initial.title || '';
    if (kind === 'car') {
      data.title = initial.title || t('kindCarRental');
      if (values.sameReturn) data.to = '';
      delete data.sameReturn;
    }
    if (kind === 'stay') data.city = pickedCity || townOf(data.address);
    // Tickets, tables and the rest sit under a stop on their day or on the day itself (decision 9). Band bookings
    // show on their own dates, so they leave any stop or day they were pinned to.
    Object.assign(data, oneDay ? placeOn(trip, data.bookingStart, place) : { stopId: '', date: '' });
    if (oneDay) data.city = data.address ? townOf(data.address) : '';
    if (!['stay', ...ONE_DAY_KINDS].includes(kind)) data.address = '';
    if (kind === 'restaurant') data.bookingEnd = '';
    const task = imported ? trip.bookings.find(item => item.id === taskId && item.status === 'todo') : null;
    if (task && task.category !== data.category) throw new Error('taskCategoryMismatch');
    if (imported) {
      // Legs from the same email can share a reference like "AB1234".
      const otherBookings = trip.bookings.filter(item => !importedBookingIds.includes(item.id));
      if (duplicateImport(otherBookings, data, task?.id)) throw new Error('importDuplicate');
    }
    const existing = task ?? booking;
    const fields = { ...data, title: validateName(data.title) };
    // A confirmed match completes the to-do in place: same booking ID, stop link and files (§6.4).
    const item = task ? completeTask(task, fields) : { ...booking, ...fields, id: newId, files: booking?.files ?? [] };
    if (values.status === 'booked') {
      for (const control of editor.querySelectorAll('[name="email-file"]:checked')) {
        const { messageId, attachmentId, name } = emailAttachments[control.value];
        try {
          const blob = await fetchAttachment(messageId, attachmentId);
          const file = new File([blob], name, { type: 'application/pdf' });
          added.push(await prepareFile(file));
        } catch {
          throw new Error('gmailAttachmentFailed');
        }
      }
    }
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
    const saved = await saveBooking(trip, existing, item, saveOptions);
    // An email with several flights: once this one is saved and the form has closed, the next opens pre-filled.
    const [next, ...rest] = draft?.legs ?? [];
    if (next) setTimeout(() => bookingForm(findTrip(trip.id) ?? trip, kindOf(next), {
      draft: { ...next, legs: rest }, importedBookingIds: [...importedBookingIds, saved.id]
    }));
  }, null, 'remove', {}, { closeButton: false });

  const form = editor.querySelector('form');
  const control = name => form.elements.namedItem(name);
  mountOpening(form, initial);
  // To book hides the confirmation and files until it's booked (decision 9 mockup, "Ticket, still to book").
  const showBooked = () => {
    const todo = control('status').value === 'todo';
    form.querySelector('[data-booked-only]').hidden = todo;
    form.querySelector('[data-booked-hint]').hidden = !todo;
    const opening = form.querySelector('[data-opening]');
    opening.hidden = !todo;
    opening.disabled = !todo;
  };
  form.querySelectorAll('[name=status]').forEach(radio => radio.addEventListener('change', showBooked));
  showBooked();

  if (journey) {
    // The landing or arrival date starts as the departure date and follows it until it's set to another day, so its
    // picker opens on the right month and a same-day journey needs no second pick.
    const depart = control('bookingStart');
    const land = control('bookingEnd');
    let following = !land.value || land.value === depart.value;
    const follow = () => {
      if (following || (land.value && land.value < depart.value)) land.value = depart.value;
      land.min = depart.value;
    };
    depart.addEventListener('change', follow);
    land.addEventListener('change', () => { following = !land.value || land.value === depart.value; });
    follow();
  }

  if (kind === 'flight') {
    const preview = form.querySelector('[data-shows-as]');
    const update = () => {
      const title = journeyTitle(normalizeJourney({ kind: 'flight', number: control('number').value, to: control('to').value }));
      preview.textContent = title ? tf('showsAs', { title }) : '';
    };
    for (const name of ['number', 'to']) control(name).addEventListener('input', update);
    update();
  }
  if (kind === 'rail') {
    // The switch changes the words and the who label; the fields stay.
    const relabel = () => {
      const words = RAIL_WORDS[control('kind').value];
      const set = (name, key) => { control(name).parentElement.firstChild.textContent = t(key); };
      set('number', words.number);
      set('from', words.from);
      set('to', words.to);
      form.querySelector('[data-who-label]').textContent = t(words.who);
    };
    form.querySelectorAll('[name=kind]').forEach(radio => radio.addEventListener('change', relabel));
  }
  if (kind === 'car') {
    // Pick-up suggests the airports and stations people arrive at that day.
    const list = form.querySelector('#car-places');
    const fill = () => {
      const day = control('bookingStart').value;
      const places = [...new Set(trip.bookings.filter(item => isJourney(item) && item.to && (item.bookingEnd || item.bookingStart) === day).map(item => item.to))];
      list.innerHTML = places.map(place => `<option value="${e(place)}"></option>`).join('');
    };
    control('bookingStart').addEventListener('change', fill);
    fill();
    const same = control('sameReturn');
    const showReturn = () => {
      form.querySelector('[data-return-place]').hidden = same.checked;
      if (!same.checked) control('to').focus();
    };
    same.addEventListener('change', showReturn);
    form.querySelector('[data-return-place]').hidden = same.checked;
  }
  if (oneDay) {
    // Place suggests the stops on the chosen day; picking one links the booking to that stop.
    const list = form.querySelector('#stop-places');
    const fill = () => {
      const day = control('bookingStart').value;
      list.innerHTML = trip.stops.filter(stop => stop.date && stop.date === day).map(stop => `<option value="${e(stop.title)}"></option>`).join('');
    };
    control('bookingStart').addEventListener('change', fill);
    fill();
    form.querySelector('[data-add-end]')?.addEventListener('click', event => {
      event.currentTarget.hidden = true;
      const end = form.querySelector('[data-end]');
      end.hidden = false;
      end.querySelector('input').focus();
    });
  }
  if (kind === 'stay') {
    // Address suggestions as you type, at most one lookup a second (README: user-triggered place lookup).
    const address = control('address');
    const results = form.querySelector('[data-address-results]');
    const status = form.querySelector('[data-address-status]');
    const controller = new AbortController();
    editor.addEventListener('close', () => controller.abort(), { once: true });
    let timer;
    address.addEventListener('input', () => {
      pickedCity = '';
      clearTimeout(timer);
      const query = address.value.trim();
      if (query.length < 4) { results.replaceChildren(); return; }
      timer = setTimeout(async () => {
        try {
          const places = await findPlaces(query, controller.signal);
          if (controller.signal.aborted || address.value.trim() !== query) return;
          results.replaceChildren(...places.map(place => {
            const choice = document.createElement('button');
            choice.type = 'button';
            choice.textContent = place.label;
            choice.addEventListener('click', () => {
              address.value = place.label.slice(0, 250);
              pickedCity = place.city ?? '';
              results.replaceChildren();
              address.focus();
            });
            return choice;
          }));
          status.textContent = t('addressHelp');
        } catch (error) {
          if (!controller.signal.aborted && error.message !== 'placeWait') status.textContent = t('placeFailed');
        }
      }, 700);
    });
  }
  if (draft) showImport(trip, draft, forTask, () => { imported = true; });
  form.querySelector(kind === 'flight' || kind === 'rail' ? '[name=number]' : kind === 'car' ? '[name=provider]' : '[name=title]')?.focus();
}

// The review line and the "complete a to-do" choice after a confirmation was read (§6.4).
function showImport(trip, draft, forTask, markImported) {
  const form = editor.querySelector('form');
  const taskMatch = form.querySelector('[data-task-match]');
  const chosen = trip.bookings.find(item => item.id === forTask && item.status === 'todo');
  const candidates = matchingTasks(trip, draft);
  if (chosen && !candidates.includes(chosen)) candidates.unshift(chosen);
  taskMatch.hidden = !candidates.length;
  taskMatch.innerHTML = candidates.length ? select('completeTask', 'taskId', [['', t('separateBooking')], ...candidates.map(task => {
    const stop = trip.stops.find(item => item.id === task.stopId);
    const day = stop?.date || task.date || task.bookingStart;
    return [task.id, [task.title, day ? dateText(day) : '', stop?.city].filter(Boolean).join(' · ')];
  })]) + `<p class="muted">${t('completeTaskHelp')}</p>` : '';
  if (chosen) taskMatch.querySelector('select').value = chosen.id;
  const messages = [t('reviewHelp')];
  if (draft.legCount > 1) messages.push(tf(draft.legIndex < draft.legCount ? 'importLegNext' : 'importLegLast', { n: draft.legIndex, count: draft.legCount }));
  if (draft.foreignPrice) messages.push(t('importForeignPrice').replace('{price}', draft.foreignPrice).replace('{currency}', trip.currency));
  if (draft.date && (draft.date < trip.start || draft.date > trip.end)) messages.push(t('importOutsideDates').replace('{date}', dateText(draft.date)));
  markImported();
  const summary = form.querySelector('[data-import-summary]');
  summary.hidden = false;
  summary.textContent = messages.join(' ');
}
