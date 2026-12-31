// Bookings with All / To book / Saved files (design screens 9, 17, 25), booking details, and the ticket viewer (18–20).
// Every member can read bookings and open tickets. Editors add, edit, import and attach (§3.1).
import { href } from '../router.js';
import { t, tf, e, dateText, formatTime, goBack, render, announce, sheetHead, closeSheet } from '../ui.js';
import { editBooking } from '../editors.js';
import { outsideTrip } from '../itinerary.js';
import { canEditContent } from '../sharing.js';
import { attachFiles, deleteBooking } from '../plan.js';
import { FileError, deleteFile, openFile, pinnedIds, prepareFile, saveOffline } from '../files.js';
import { saving } from './stop.js';
import { isBandBooking } from '../travelers.js';
import { journeySheet } from './journey.js';

const filters = ['all', 'todo', 'files'];
const fileKind = file => file.type?.startsWith('image/') ? 'qr' : 'pdf';
const linkedStop = (trip, booking) => trip.stops.find(stop => stop.id === booking.stopId);
const bookingHref = (trip, booking) => href('booking', { tripId: trip.id, bookingId: booking.id });
const accept = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,application/pdf,image/png,image/jpeg,image/webp,image/heic';

function when(trip, booking) {
  const range = [booking.bookingStart, booking.bookingEnd].filter(Boolean);
  const day = range[0] ?? linkedStop(trip, booking)?.date ?? booking.date;
  if (!day) return '';
  return range.length === 2 && range[0] !== range[1] ? range.map(dateText).join(' – ') : dateText(day);
}

// Which shared files this device has saved offline. Device trips keep every file on the device.
let pinned = { tripId: '', ids: new Set() };
const savedHere = (trip, file) => !trip.shared || (pinned.tripId === trip.id && pinned.ids.has(file.id));
export function loadPinned(trip) {
  if (!trip.shared) return;
  void pinnedIds(trip).then(ids => {
    const before = pinned.tripId === trip.id ? [...pinned.ids].sort().join() : null;
    pinned = { tripId: trip.id, ids };
    if (before !== [...ids].sort().join()) render({ background: true });
  });
}
export const fileState = (trip, file) => t(savedHere(trip, file) ? 'savedOffline' : 'notSavedOffline');

export const openFileLink = (trip, file) => `<a class="quiet-link" href="${href('ticket', { tripId: trip.id, fileId: file.id })}">${t(fileKind(file) === 'qr' ? 'openQr' : 'openPdf')}</a>`;

function bookingRow(trip, booking) {
  const file = booking.files[0];
  const status = booking.status !== 'booked' ? t('todo') : file ? fileState(trip, file) : t('noFileYet');
  const action = file ? openFileLink(trip, file)
    : booking.status !== 'booked' ? `<button type="button" class="quiet content-edit" data-action="import-booking" data-id="${e(booking.id)}">${t('importBooking')}</button>`
    : `<a class="quiet-link content-edit" href="${bookingHref(trip, booking)}">${t('attachAction')}</a>`;
  return `<li><a class="row-main" href="${bookingHref(trip, booking)}"><strong>${e(booking.title)}</strong>
    <span class="muted">${e([when(trip, booking), status].filter(Boolean).join('  /  '))}</span>${outsideTrip(trip, booking) ? `<span class="hint">${t('outsideTripDates')}</span>` : ''}</a>${action}</li>`;
}

export function bookingsView(trip, route) {
  const filter = filters.includes(route.query.filter) ? route.query.filter : 'all';
  const files = trip.bookings.flatMap(booking => booking.files.map(file => ({ booking, file })));
  const counts = { all: trip.bookings.length, todo: trip.bookings.filter(item => item.status !== 'booked').length, files: files.length };
  const booked = counts.all - counts.todo;
  const labels = { all: t('all'), todo: t('todo'), files: t('savedFiles') };
  const chips = filters.map(key => `<a class="chip" href="${href('bookings', { tripId: trip.id }, { filter: key === 'all' ? '' : key })}" data-replace
    ${key === filter ? 'aria-current="true"' : ''}>${labels[key]} <span class="count">${counts[key]}</span></a>`).join('');
  const list = filter === 'files'
    ? files.map(({ booking, file }) => `<li><a class="row-main" href="${href('ticket', { tripId: trip.id, fileId: file.id })}"><strong>${e(booking.title)}</strong>
        <span class="muted">${e([when(trip, booking), fileState(trip, file)].filter(Boolean).join('  /  '))}</span></a>${openFileLink(trip, file)}</li>`).join('')
    : trip.bookings.filter(item => filter === 'all' || item.status !== 'booked').map(item => bookingRow(trip, item)).join('');
  const empty = filter === 'files' ? t('noFiles') : t(trip.bookings.length ? 'none' : 'noBookings');
  return {
    html: `<div class="page-head"><h1>${t('bookings')}</h1><button type="button" class="pill primary content-edit" data-action="booking" data-id="">+ ${t('bookingSingular')}</button></div>
      <p class="muted subhead">${e(tf('bookedSummary', { booked, total: counts.all }))}  /  ${e(tf('filesSummary', { n: counts.files }))}</p>
      <nav class="chips" aria-label="${t('bookings')}">${chips}</nav>
      ${list ? `<ul class="list">${list}</ul>` : `<p class="empty">${empty}</p>`}`,
    mount() { loadPinned(trip); }
  };
}

const fieldRow = (label, value, aside = '') => `<li><div><strong>${label}</strong>${value ? `<span class="muted">${value}</span>` : ''}</div>${aside ? `<span class="aside">${aside}</span>` : ''}</li>`;

async function attachChosen(trip, booking, input, root, after = async () => {}) {
  const chosen = [...input.files];
  input.value = '';
  if (!chosen.length) return;
  let done = false;
  await saving(root, async () => {
    const prepared = [];
    for (const file of chosen) prepared.push(await prepareFile(file));
    announce(t('uploading'));
    await attachFiles(trip, booking, prepared);
    await after();
    done = true;
  });
  if (done) { announce(t('attached')); render(); }
}

// Files chosen on the booking sheet, checked but not uploaded until Save. Kept outside the DOM, so a background
// refresh of the sheet doesn't lose them; dropped when another booking's sheet opens.
let staged = { bookingId: '', files: [] };
export const stagedFor = booking => {
  if (staged.bookingId !== booking.id) staged = { bookingId: booking.id, files: [] };
  return staged.files;
};
export const resetStaged = () => { staged = { bookingId: '', files: [] }; };

// Booking details (design gap built from the field-row list): what was booked, where it shows, and its files.
function bookingSheet(trip, route) {
  const booking = trip.bookings.find(item => item.id === route.params.bookingId);
  if (!booking) return { html: sheetHead(t('notAvailable')) + `<p class="muted">${t('notAvailableHelp')}</p>` };
  if (isBandBooking(booking)) return journeySheet(trip, booking);
  const pending = stagedFor(booking);
  const stop = linkedStop(trip, booking);
  const shows = stop ? t('showUnderStop').replace('{stop}', () => stop.title) + (stop.date ? ' · ' + dateText(stop.date) : '')
    : booking.date ? dateText(booking.date) : t('bookingsOnly');
  const confirmation = [booking.reference, booking.provider].filter(Boolean).join('  /  ');
  const rows = [
    fieldRow(t('status'), e(t(booking.status === 'booked' ? 'booked' : 'todo')), outsideTrip(trip, booking) ? `<span class="hint">${t('outsideTripDates')}</span>` : ''),
    when(trip, booking) ? fieldRow(t('when'), e(when(trip, booking))) : '',
    fieldRow(t('showsIn'), e(shows)),
    booking.city ? fieldRow(t('city'), e(booking.city)) : '',
    booking.partySize ? fieldRow(t('partySize'), e(tf('guestsN', { n: booking.partySize }))) : '',
    confirmation ? fieldRow(t('confirmation'), e(confirmation)) : '',
    /^https:\/\//i.test(booking.url ?? '') ? fieldRow(t('provider'), '', `<a class="quiet-link" href="${e(booking.url)}" target="_blank" rel="noopener noreferrer">↗</a>`) : '',
    ...booking.files.map(file => fieldRow(e(file.name), e(fileState(trip, file)), openFileLink(trip, file))),
    ...pending.map((file, index) => fieldRow(e(file.name), e(t('readyToSave')),
      `<button type="button" class="quiet" data-unstage="${index}" aria-label="${e(t('removeFile') + ' · ' + file.name)}">${t('unstage')}</button>`)),
    booking.notes ? fieldRow(t('notes'), e(booking.notes)) : ''
  ].join('');
  return {
    html: sheetHead(e(booking.title), e(t(booking.category))) + `<ul class="field-rows">${rows}</ul>
      ${trip.shared ? `<p class="muted content-edit">${t('sharedWithTravelers')}</p>` : ''}
      <p class="error" role="alert"></p>
      <div class="stack">
        ${pending.length ? `<button type="button" class="pill primary wide content-edit" data-save-files>${t('saveFiles')}</button>` : ''}
        <label class="pill ${pending.length ? 'mist' : 'primary'} wide file-pick content-edit">${t(pending.length ? 'attachAnother' : 'attachFile')}<input type="file" accept="${accept}" multiple data-attach></label>
        ${booking.status !== 'booked' ? `<button type="button" class="pill mist wide content-edit" data-booking-import>${t('importBooking')}</button>` : ''}
        <button type="button" class="pill mist wide content-edit" data-booking-edit>${t('edit')}</button>
        <button type="button" class="pill mist wide danger-text content-edit" data-booking-delete>${t('remove')}</button>
      </div>`,
    mount(sheet) {
      loadPinned(trip);
      const editable = () => canEditContent(trip, 'bookings');
      sheet.querySelector('[data-booking-edit]')?.addEventListener('click', () => { if (editable()) editBooking(trip, booking.id); });
      sheet.querySelector('[data-booking-import]')?.addEventListener('click', () => { if (editable()) editBooking(trip, '', { startImport: true, forTask: booking.id }); });
      sheet.querySelector('[data-booking-delete]')?.addEventListener('click', async () => {
        if (!editable() || !confirm(tf('deleteBookingPrompt', { booking: booking.title }))) return;
        let done = false;
        await saving(sheet, async () => { await deleteBooking(trip, booking); done = true; });
        if (!done) return;
        resetStaged();
        announce(t('bookingDeleted'));
        if (!closeSheet()) render();
      });
      const error = sheet.querySelector('.error');
      // Choosing checks each file at once, so a wrong file is refused before Save; nothing uploads yet.
      const input = sheet.querySelector('[data-attach]');
      input?.addEventListener('change', async () => {
        const chosen = [...input.files];
        input.value = '';
        if (!editable() || !chosen.length) return;
        error.textContent = '';
        for (const file of chosen) {
          try { pending.push(await prepareFile(file)); } catch (cause) { error.textContent = t(cause.message); }
        }
        const message = error.textContent;
        render();
        if (message) document.querySelector('#sheet .error').textContent = message;
      });
      sheet.querySelectorAll('[data-unstage]').forEach(control => control.addEventListener('click', () => {
        pending.splice(Number(control.dataset.unstage), 1);
        render();
      }));
      sheet.querySelector('[data-save-files]')?.addEventListener('click', async () => {
        if (!editable() || !pending.length) return;
        let done = false;
        await saving(sheet, async () => {
          announce(t('uploading'));
          await attachFiles(trip, booking, [...pending]);
          done = true;
        });
        if (!done) return;
        resetStaged();
        announce(t('attached'));
        if (!closeSheet()) render();
      });
    }
  };
}

export const sheet = (trip, route) => route.sheet === 'booking' ? bookingSheet(trip, route) : null;

let objectURL;
export function releaseTicket() {
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
}

export function ticketView(trip, route) {
  const booking = trip.bookings.find(item => item.files.some(file => file.id === route.params.fileId));
  const metadata = booking?.files.find(file => file.id === route.params.fileId);
  const back = `<button type="button" class="pill mist wide" data-action="ticket-back">${t('back')}</button>`;
  // Missing file, no connection, or no access: each says what happened and how to recover (§6.5).
  const missing = (title, code = 'noTicketHelp') => `<div class="page-head"><h1>${e(title)}</h1></div><p class="muted subhead">${t('ticketMissingTitle')}</p>
    <section class="explainer"><h2>${t('ticketMissingTitle')}</h2><p>${t(code)}</p></section>
    <p class="error" role="alert"></p>
    <div class="stack">${booking && code !== 'fileOffline' && code !== 'forbidden' ? `<label class="pill primary wide file-pick content-edit">${t('chooseFile')}<input type="file" accept="${accept}" data-replace-file></label>` : ''}
      ${booking ? `<a class="pill mist wide" href="${bookingHref(trip, booking)}">${t('viewBooking')}</a>` : ''}${back}</div>`;
  if (!metadata) return { html: missing(t('ticket')) };
  const stop = linkedStop(trip, booking);
  const day = stop?.date || booking.bookingStart || booking.date;
  const stamp = [stop?.time ? formatTime(stop.time) : '', day ? dateText(day) : ''].filter(Boolean).join('  /  ');
  const pdf = fileKind(metadata) === 'pdf';
  return {
    html: `<div class="page-head"><h1>${e(booking.title)}</h1></div>
      <p class="muted subhead"><span data-ticket-state>${trip.shared ? t('loading') : t('savedOffline')}</span>  /  ${e(metadata.name)}</p>
      <section class="ticket-card">${stamp ? `<p class="ticket-stamp">${e(stamp)}</p>` : ''}<div class="ticket-file" data-ticket><p class="muted">…</p></div></section>
      <p class="muted" data-ticket-hint hidden>${t('homeScreenHint')}</p>
      <div class="stack"><button type="button" class="pill primary wide" data-save-offline hidden>${t('saveOffline')}</button>
        ${pdf ? `<a class="pill mist wide" data-ticket-open target="_blank" rel="noopener" hidden>${t('openInBrowser')}</a>` : ''}
        <a class="pill mist wide" data-ticket-download hidden>${t(pdf ? 'download' : 'saveFile')}</a>${back}</div>`,
    mount(root) {
      let active = true;
      const showMissing = code => {
        root.innerHTML = missing(booking.title, code);
        const input = root.querySelector('[data-replace-file]');
        // Choosing a file replaces the missing one on the same booking.
        input?.addEventListener('change', () => {
          if (!canEditContent(trip, 'bookings')) return;
          void attachChosen(trip, booking, input, root, () => (trip.shared ? deleteFile(trip, metadata.id).catch(() => {}) : Promise.resolve()));
        });
      };
      openFile(trip, metadata).then(({ blob, saved }) => {
        if (!active) return;
        releaseTicket();
        objectURL = URL.createObjectURL(blob);
        const host = root.querySelector('[data-ticket]');
        const view = document.createElement(pdf ? 'iframe' : 'img');
        view.src = objectURL;
        if (view.tagName === 'IMG') view.alt = metadata.name; else view.title = metadata.name;
        host.replaceChildren(view);
        for (const link of root.querySelectorAll('[data-ticket-download], [data-ticket-open]')) { link.href = objectURL; link.hidden = false; }
        root.querySelector('[data-ticket-download]').download = metadata.name;
        const status = root.querySelector('[data-ticket-state]');
        status.textContent = t(saved ? 'savedOffline' : 'notSavedOffline');
        const save = root.querySelector('[data-save-offline]');
        save.hidden = saved;
        save.addEventListener('click', async () => {
          save.disabled = true;
          try {
            const persistent = await saveOffline(trip, metadata);
            status.textContent = t('savedOffline');
            save.hidden = true;
            root.querySelector('[data-ticket-hint]').hidden = persistent;
            announce(t('savedOfflineDone'));
            pinned = { tripId: '', ids: new Set() };
            dispatchEvent(new Event('tickets-saved'));
          } catch { announce(t('saveError')); save.disabled = false; }
        });
      }).catch(error => { if (active) showMissing(error instanceof FileError ? error.message : 'fileFailed'); });
      return () => { active = false; releaseTicket(); };
    }
  };
}

export const actions = {
  booking: (trip, id) => editBooking(trip, id),
  'import-booking': (trip, id) => editBooking(trip, '', { startImport: true, forTask: id }),
  'ticket-back': trip => goBack(href('bookings', { tripId: trip.id }, { filter: 'files' }))
};
