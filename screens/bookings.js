// Bookings with All / To book / Booked (design/bookings-tab.html), booking details, and the ticket viewer (18–20).
// Every member can read bookings and open tickets. Editors add, edit and import; files are added in Edit (§3.1).
import { href } from '../router.js';
import { state, t, tf, e, dateText, dayText, formatTime, goBack, render, announce, sheetHead } from '../ui.js';
import { editBooking } from '../editors.js';
import { outsideTrip } from '../itinerary.js';
import { canEditContent } from '../sharing.js';
import { attachFiles } from '../plan.js';
import { FileError, deleteFile, openFile, pinnedIds, prepareFile, saveOffline } from '../files.js';
import { saving } from './stop.js';
import { isJourney, journeyTitle, myMemberId, travelersOf } from '../travelers.js';
import { FILTERS, bookingIcon, detailLine, filterBookings, kindOf, tileOf } from '../booking-kinds.js';
import { account } from '../sync.js';
import { journeySheet, faces } from './journey.js';
import { deviceZone, nextBookingOpening, openingTimeText } from '../booking-opening.js';
import { reminderHref, reminderSheet } from './reminders.js';

const fileKind = file => file.type?.startsWith('image/') ? 'qr' : 'pdf';
const linkedStop = (trip, booking) => trip.stops.find(stop => stop.id === booking.stopId);
const bookingHref = (trip, booking) => href('booking', { tripId: trip.id, bookingId: booking.id });
const accept = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,application/pdf,image/png,image/jpeg,image/webp,image/heic';
const shortDay = value => new Intl.DateTimeFormat(state.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
export const detailFormats = () => ({ day: dayText, short: shortDay, time: formatTime, nights: n => tf('nightsN', { n }) });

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

const fileIcons = {
  pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>'
};
// A saved file on the booking sheet: the whole card opens it, so it reads as a file, not as a line of details.
export function fileCard(trip, file, label = '') {
  const kind = fileKind(file);
  const meta = [label, fileState(trip, file)].filter(Boolean).join(' · ');
  return `<a class="file-card" href="${href('ticket', { tripId: trip.id, fileId: file.id })}">
    <span class="file-icon ${kind}" aria-hidden="true"><svg viewBox="0 0 24 24">${fileIcons[kind]}</svg></span>
    <span class="file-text"><b>${e(file.name)}</b><span class="muted">${e(meta)}</span></span>
    <span class="file-open">${t('openFileShort')}<span aria-hidden="true"> ↗</span></span></a>`;
}

// A row per booking (bookings tab, decision 1): the kind's tile, the name, one detail line, faces and a state badge.
function bookingRow(trip, booking, myId) {
  const { icon, tone } = tileOf(booking);
  const file = booking.files.find(item => savedHere(trip, item));
  const badge = booking.status !== 'booked' ? `<span class="badge todo">${t('todo')}</span>`
    : file ? `<span class="badge saved">${t('savedShort')}</span>` : '';
  const who = travelersOf(trip, booking);
  const detail = detailLine(trip, booking, detailFormats());
  return `<li><a class="booking-row" href="${bookingHref(trip, booking)}">
    <span class="category-tile ${tone}" role="img" aria-label="${e(t('kindTile_' + kindOf(booking)))}">${bookingIcon(icon)}</span>
    <span class="booking-text"><strong>${e(isJourney(booking) ? journeyTitle(booking) || booking.title : booking.title)}</strong>${detail ? `<span class="muted">${e(detail)}</span>` : ''}
      ${outsideTrip(trip, booking) ? `<span class="hint">${t('outsideTripDates')}</span>` : ''}</span>
    <span class="booking-end">${who.length ? faces(trip, who, myId) : ''}${badge}</span></a></li>`;
}

export function bookingsView(trip, route) {
  const filter = FILTERS.includes(route.query.filter) ? route.query.filter : 'all';
  const myId = myMemberId(trip, account.user?.id);
  const counts = Object.fromEntries(FILTERS.map(key => [key, filterBookings(trip.bookings, key).length]));
  const files = trip.bookings.reduce((n, booking) => n + booking.files.length, 0);
  const labels = { all: t('all'), todo: t('todo'), booked: t('booked') };
  const chips = FILTERS.map(key => `<a class="chip" href="${href('bookings', { tripId: trip.id }, { filter: key === 'all' ? '' : key })}" data-replace
    ${key === filter ? 'aria-current="true"' : ''}>${labels[key]} <span class="count">${counts[key]}</span></a>`).join('');
  const list = filterBookings(trip.bookings, filter).map(item => bookingRow(trip, item, myId)).join('');
  const next = nextBookingOpening(trip.bookings);
  const featured = next && filter !== 'booked' ? `<section class="explainer">
      <h2>${t('bookingOpens')} · ${e(journeyTitle(next) || next.title)}</h2>
      <p>${e(openingTimeText(next.opensAt, next.opensZone, state.locale))}</p>
      <p>${e(tf('openingYourTime', { time: openingTimeText(next.opensAt, deviceZone(), state.locale) }))}</p>
      <a class="pill lime" href="${reminderHref(trip, next)}">${t('setReminder')}</a>
    </section>` : '';
  return {
    html: `<div class="page-head"><h1>${t('bookings')}</h1><button type="button" class="pill primary content-edit" data-action="booking" data-id="">+ ${t('bookingSingular')}</button></div>
      <p class="muted subhead">${e(tf('bookedSummary', { booked: counts.booked, total: counts.all }))}  /  ${e(tf('filesSummary', { n: files }))}</p>
      <nav class="chips" aria-label="${t('bookings')}">${chips}</nav>
      ${featured}
      ${list ? `<ul class="list booking-list">${list}</ul>` : `<p class="empty">${t(trip.bookings.length ? 'none' : 'noBookings')}</p>`}`,
    mount() { loadPinned(trip); }
  };
}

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

// Every booking opens the same details sheet (itinerary band design, "Details: 2. Journey"); it has no Attach file.
function bookingSheet(trip, route) {
  const booking = trip.bookings.find(item => item.id === route.params.bookingId);
  if (!booking) return { html: sheetHead(t('notAvailable')) + `<p class="muted">${t('notAvailableHelp')}</p>` };
  return journeySheet(trip, booking);
}

export function sheet(trip, route) {
  if (route.sheet === 'booking') return bookingSheet(trip, route);
  if (route.sheet === 'reminders') {
    const booking = trip.bookings.find(item => item.id === route.params.bookingId);
    return booking ? reminderSheet(trip, booking) : null;
  }
  return null;
}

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
  'ticket-back': trip => goBack(href('bookings', { tripId: trip.id }))
};
