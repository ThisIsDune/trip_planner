// Bookings with All / To book / Saved files (design screens 9, 17, 25) and the ticket viewer (18–20).
import { loadFile } from '../storage.js';
import { href } from '../router.js';
import { t, tf, e, dateText, formatTime, goBack } from '../ui.js';
import { editBooking } from '../editors.js';
import { outsideTrip } from '../itinerary.js';

const filters = ['all', 'todo', 'files'];
const fileKind = file => file.type?.startsWith('image/') ? 'qr' : 'pdf';
const linkedStop = (trip, booking) => trip.stops.find(stop => stop.id === booking.stopId);

function when(trip, booking) {
  const range = [booking.bookingStart, booking.bookingEnd].filter(Boolean);
  const day = range[0] ?? linkedStop(trip, booking)?.date ?? booking.date;
  if (!day) return '';
  return range.length === 2 && range[0] !== range[1] ? range.map(dateText).join(' – ') : dateText(day);
}

const openFileLink = (trip, file) => `<a class="quiet-link" href="${href('ticket', { tripId: trip.id, fileId: file.id })}">${t(fileKind(file) === 'qr' ? 'openQr' : 'openPdf')}</a>`;

function bookingRow(trip, booking) {
  const file = booking.files[0];
  const status = booking.status !== 'booked' ? t('todo') : file ? t('savedOffline') : t('noFileYet');
  const action = file ? openFileLink(trip, file)
    : booking.status !== 'booked' ? `<button type="button" class="quiet content-edit" data-action="import-booking" data-id="${e(booking.id)}">${t('importBooking')}</button>`
    : `<button type="button" class="quiet content-edit" data-action="booking" data-id="${e(booking.id)}">${t('attachAction')}</button>`;
  return `<li><button type="button" class="row-main" data-action="booking" data-id="${e(booking.id)}"><strong>${e(booking.title)}</strong>
    <span class="muted">${e([when(trip, booking), status].filter(Boolean).join('  /  '))}</span>${outsideTrip(trip, booking) ? `<span class="hint">${t('outsideTripDates')}</span>` : ''}</button>${action}</li>`;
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
        <span class="muted">${e([when(trip, booking), t('savedOffline')].filter(Boolean).join('  /  '))}</span></a>${openFileLink(trip, file)}</li>`).join('')
    : trip.bookings.filter(item => filter === 'all' || item.status !== 'booked').map(item => bookingRow(trip, item)).join('');
  const empty = filter === 'files' ? t('noFiles') : t(trip.bookings.length ? 'none' : 'noBookings');
  return {
    html: `<div class="page-head"><h1>${t('bookings')}</h1><button type="button" class="pill primary content-edit" data-action="booking" data-id="">+ ${t('bookingSingular')}</button></div>
      <p class="muted subhead">${e(tf('bookedSummary', { booked, total: counts.all }))}  /  ${e(tf('filesSummary', { n: counts.files }))}</p>
      <nav class="chips" aria-label="${t('bookings')}">${chips}</nav>
      ${list ? `<ul class="list">${list}</ul>` : `<p class="empty">${empty}</p>`}`
  };
}

let objectURL;
export function releaseTicket() {
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
}

export function ticketView(trip, route) {
  const booking = trip.bookings.find(item => item.files.some(file => file.id === route.params.fileId));
  const metadata = booking?.files.find(file => file.id === route.params.fileId);
  const back = `<button type="button" class="primary wide" data-action="ticket-back">${t('back')}</button>`;
  const missing = (title, bookingId) => `<div class="page-head"><h1>${e(title)}</h1></div><p class="muted subhead">${t('noTicket')}</p>
    <section class="explainer"><h2>${t('noTicket')}</h2><p>${t('noTicketHelp')}</p></section>
    <div class="stack">${bookingId ? `<button type="button" class="primary wide" data-action="booking" data-id="${e(bookingId)}">${t('viewBooking')}</button>` : ''}${back}</div>`;
  if (!metadata) return { html: missing(t('ticket'), '') };
  const stop = linkedStop(trip, booking);
  const day = stop?.date || booking.bookingStart || booking.date;
  const stamp = [stop?.time ? formatTime(stop.time) : '', day ? dateText(day) : ''].filter(Boolean).join('  /  ');
  return {
    html: `<div class="page-head"><h1>${e(booking.title)}</h1></div>
      <p class="muted subhead">${t('savedOffline')}  /  ${e(metadata.name)}</p>
      <section class="ticket-card">${stamp ? `<p class="ticket-stamp">${e(stamp)}</p>` : ''}<div class="ticket-file" data-ticket><p class="muted">…</p></div></section>
      <div class="stack"><a class="pill mist wide" data-ticket-download hidden>${t('saveFile')}</a>${back}</div>`,
    mount(root) {
      let active = true;
      loadFile(metadata.id).then(file => {
        if (!active) return;
        if (!file?.blob) throw new Error('missing');
        releaseTicket();
        objectURL = URL.createObjectURL(file.blob);
        const host = root.querySelector('[data-ticket]');
        const view = document.createElement(file.type.startsWith('image/') ? 'img' : 'iframe');
        view.src = objectURL;
        if (view.tagName === 'IMG') view.alt = metadata.name; else view.title = metadata.name;
        host.replaceChildren(view);
        const download = root.querySelector('[data-ticket-download]');
        download.href = objectURL;
        download.download = metadata.name;
        download.hidden = false;
      }).catch(() => { if (active) root.innerHTML = missing(booking.title, booking.id); });
      return () => { active = false; releaseTicket(); };
    }
  };
}

export const actions = {
  booking: (trip, id) => editBooking(trip, id),
  'import-booking': trip => editBooking(trip, '', { startImport: true }),
  'ticket-back': trip => goBack(href('bookings', { tripId: trip.id }, { filter: 'files' }))
};
