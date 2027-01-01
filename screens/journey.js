// The booking sheet for every booking (itinerary band design, "Details: 2. Journey"; bookings tab, decision 2).
// Journeys show both ends; tickets, tables and the rest show their day. A journey is shared; its confirmation and
// ticket rows belong to whoever opens it. The sheet opens files but never attaches them: files are added in Edit.
import { href } from '../router.js';
import { state, t, tf, e, dayText, formatTime, announce, sheetHead, closeSheet, render, avatar } from '../ui.js';
import { editBooking } from '../editors.js';
import { canEditContent } from '../sharing.js';
import { deleteBooking, leaveBooking } from '../plan.js';
import { ONE_DAY_KINDS, bookingIcon, kindOf, placeText, tileOf } from '../booking-kinds.js';
import { account } from '../sync.js';
import { bandItems, endOf } from '../band.js';
import { durationText, flightMinutes, zoneLabel } from '../times.js';
import { deviceZone, openingTimeText } from '../booking-opening.js';
import { reminderHref } from './reminders.js';
import { codeFor, isJourney, journeyTitle, myFile, myMemberId, sharedFiles, sheetButtons, travelersOf } from '../travelers.js';
import { saving } from './stop.js';
import { fileCard, loadPinned } from './bookings.js';

const withoutColon = text => text.replace(/[:：]\s*$/, '');
const fieldRow = (label, value, aside = '') => `<li><div><b>${label}</b>${value ? `<span class="v">${value}</span>` : ''}</div>${aside}</li>`;

const kindWord = booking => t(booking.kind + 'Word');
const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// One end of the journey: a label, a large line and a small line.
function end(booking, side) {
  const start = side === 'start';
  const date = start ? booking.bookingStart : endOf(booking);
  const time = (start ? booking.bookingStartTime : booking.bookingEndTime) ?? '';
  // "Sat, Jan 23": short enough to keep each end on two lines at phone width.
  const dateLine = date ? dayText(date) : '';
  if (booking.kind === 'flight') {
    // Each time is local to its airport, so it carries the zone ("1:06pm GMT"); the duration between them is real.
    const airport = start ? booking.from : booking.to;
    const zone = time && zoneLabel(airport, date, time);
    return { label: withoutColon(t(start ? 'bandDeparts' : 'bandLands')), big: airport || '–',
      sub: [time && [formatTime(time), zone].filter(Boolean).join(' '), dateLine].filter(Boolean).join(', ') };
  }
  const label = booking.kind === 'car_rental' ? t(start ? 'startLabelCar' : 'endLabelCar')
    : isJourney(booking) ? withoutColon(t(start ? 'bandDeparts' : 'bandArrives')) : t(start ? 'checkIn' : 'checkOut');
  const place = isJourney(booking) ? (start ? booking.from : booking.to) : dateLine;
  return { label, big: time ? formatTime(time) : '–', sub: place ?? '' };
}

function between(booking) {
  if (booking.kind === 'flight') {
    const minutes = flightMinutes({ from: booking.from, to: booking.to, startDate: booking.bookingStart, startTime: booking.bookingStartTime,
      endDate: endOf(booking), endTime: booking.bookingEndTime });
    return minutes == null || minutes < 0 ? '' : durationText(minutes, state.locale);
  }
  if (isJourney(booking) || !booking.bookingStart || !endOf(booking)) return '';
  const n = dayCount(booking.bookingStart, booking.bookingEnd);
  return n > 0 ? tf(booking.kind === 'car_rental' ? 'daysN' : 'nightsN', { n }) : '';
}

// Where it is, with a map link: a stay's or table's address, a car's pick-up place, or a ticket's stop.
function placeRow(trip, booking) {
  const kind = kindOf(booking);
  const stop = booking.stopId ? trip.stops.find(item => item.id === booking.stopId) : null;
  const text = kind === 'car' ? booking.from : placeText(trip, booking) || booking.city;
  if (!text || isJourney(booking)) return '';
  const query = kind === 'car' ? booking.from : stop ? [stop.address || stop.title, stop.city].filter(Boolean).join(', ') : booking.address || booking.city;
  const label = kind === 'car' ? t(booking.to && booking.to !== booking.from ? 'pickUpPlace' : 'placeLabel') : t('placeLabel');
  const back = kind === 'car' && booking.to && booking.to !== booking.from ? `<span class="muted">${e(t('returnPlace'))}: ${e(booking.to)}</span>` : '';
  return `<div class="place-card"><div><b>${e(label)}</b><span class="muted">${e(text)}</span>${back}</div>
    <a class="quiet-link" href="https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}" target="_blank" rel="noopener noreferrer">${t('mapLink')}</a></div>`;
}

function journeyBlock(trip, booking) {
  if (ONE_DAY_KINDS.includes(kindOf(booking))) {
    const day = booking.bookingStart || booking.date || trip.stops.find(stop => stop.id === booking.stopId)?.date || '';
    if (!day) return placeRow(trip, booking);
    const last = booking.bookingEnd && booking.bookingEnd !== day ? booking.bookingEnd : '';
    const big = last ? `${dayText(day)} – ${dayText(last)}` : booking.bookingStartTime ? formatTime(booking.bookingStartTime) : dayText(day);
    const sub = last || !booking.bookingStartTime ? '' : dayText(day);
    return `<div class="journey single"><div class="end"><span class="big">${e(big)}</span>${sub ? `<span class="sub">${e(sub)}</span>` : ''}</div></div>${placeRow(trip, booking)}`;
  }
  const [a, b] = [end(booking, 'start'), end(booking, 'end')];
  const side = x => `<div class="end"><span class="lbl">${e(x.label)}</span><span class="big">${e(x.big)}</span><span class="sub">${e(x.sub)}</span></div>`;
  const span = between(booking);
  return `<div class="journey">${side(a)}<div class="mid">${span ? `<span>${e(span)}</span>` : ''}<i></i></div>${side(b)}</div>${placeRow(trip, booking)}`;
}

export function faces(trip, ids, myId) {
  const faces = ids.map(id => {
    const mine = id === myId;
    const member = trip.members.find(item => item.id === id);
    const face = avatar({ ...member, name: mine ? account.user?.user_metadata?.full_name || t('you') : member?.name });
    return mine ? `<span class="face-me">${face}</span>` : face;
  }).join('');
  return `<span class="avatars">${faces}</span>`;
}

export function journeySheet(trip, booking) {
  const myId = myMemberId(trip, account.user?.id);
  const journey = isJourney(booking);
  const kind = kindWord(booking);
  const on = !trip.shared || travelersOf(trip, booking).includes(myId);
  const buttons = sheetButtons(trip, booking, myId);
  const nameOf = id => id === myId ? t('you') : trip.members.find(member => member.id === id)?.name || t('traveler');
  const who = travelersOf(trip, booking);
  const mine = myFile(trip, booking, myId);
  const passLabel = booking.kind === 'flight' ? 'yourBoardingPass' : 'yourTicket';
  const rows = [];
  if (booking.status === 'todo' && booking.opensZone && Number.isFinite(Date.parse(booking.opensAt))) {
    const venue = openingTimeText(booking.opensAt, booking.opensZone, state.locale);
    const traveler = openingTimeText(booking.opensAt, deviceZone(), state.locale);
    const before = dayCount(booking.opensAtLocal?.slice(0, 10), booking.bookingStart);
    const lead = before > 0 ? `<br>${e(tf(before === 1 ? 'openingBeforeOneDay' : 'openingBeforeDays', { n: before }))}` : '';
    rows.push(fieldRow(t(Date.parse(booking.opensAt) <= Date.now() ? 'bookingOpenNow' : 'bookingOpens'),
      `${e(venue)}<br>${e(tf('openingYourTime', { time: traveler }))}${lead}`));
  }
  if (trip.shared && who.length) {
    rows.push(fieldRow(t('whoOnIt'), e(who.map(nameOf).join(state.locale === 'en' ? ', ' : '、')), faces(trip, who, myId)));
  }
  if (journey && trip.shared && !on) {
    const own = bandItems(trip, booking.bookingStart ?? '', myId).find(item => item.mine && item.booking.id !== booking.id)?.booking;
    rows.push(fieldRow(t('notOnThis').replace('{kind}', kind), own ? e(tf('yourOwnJourney', { title: journeyTitle(own) || own.title })) : '',
      own ? `<a class="quiet-link" href="${href('booking', { tripId: trip.id, bookingId: own.id })}">${t('viewLink')}</a>` : ''));
  }
  if (on) {
    const code = codeFor(trip, booking, myId);
    const value = [code, booking.provider].filter(Boolean).join('  /  ');
    if (value) rows.push(fieldRow(t(journey ? 'yourConfirmation' : 'confirmation'), e(value),
      code ? `<button type="button" class="quiet" data-copy="${e(code)}">${t('copyCode')}</button>` : ''));
    if (journey && !mine) rows.push(fieldRow(t(passLabel), e(t('notAddedYet'))));
  }
  if (booking.notes) rows.push(fieldRow(t('notes'), e(booking.notes)));
  // Files sit under the details as cards you tap to open; my own pass comes first.
  const files = [...(on && journey && mine ? [fileCard(trip, mine, t(passLabel))] : []), ...sharedFiles(trip, booking).map(file => fileCard(trip, file))];

  const leave = buttons.removeMe ? `<button type="button" class="pill mist wide danger-text content-edit" data-booking-leave>${t('removeMe')}</button>` : '';
  const remove = buttons.delete ? `<button type="button" class="pill mist wide danger-text content-edit" data-booking-delete>${t('remove')}</button>` : '';
  const edit = buttons.edit ? `<button type="button" class="pill primary wide content-edit" data-booking-edit>${t('edit')}</button>` : '';
  // Three actions: Edit gets its own row, and Remove me and Delete share the one below.
  const actions = leave && remove ? `${edit}<div class="duo">${leave}${remove}</div>` : `<div class="duo">${edit}${leave}${remove}</div>`;
  // A to-do can still be completed from its confirmation email (§6.4).
  const importButton = booking.status !== 'booked' && buttons.edit ? `<button type="button" class="pill mist wide content-edit" data-booking-import>${t('importConfirmation')}</button>` : '';
  const reminder = booking.status !== 'todo' ? '' : booking.opensAt
    ? `<a class="pill mist wide" href="${reminderHref(trip, booking)}">${t('setReminder')}</a>`
    : `<p class="muted">${t('openingNeededForReminder')}</p>`;
  const { icon, tone } = tileOf(booking);
  const note = journey ? (trip.shared ? `<p class="muted">${e(tf('personalVisibility', { kind }))}</p>` : '')
    : trip.shared ? `<p class="muted content-edit">${t('sharedWithTravelers')}</p>` : '';

  return {
    html: sheetHead(`<span class="category-tile ${tone}" aria-hidden="true">${bookingIcon(icon)}</span>${e(journeyTitle(booking) || booking.title)}`,
        e([booking.provider, t('kindTile_' + kindOf(booking)), booking.status !== 'booked' ? t('todo') : ''].filter(Boolean).join(' · ')))
      + journeyBlock(trip, booking)
      + `<ul class="field-rows">${rows.join('')}</ul>${files.length ? `<div class="file-cards">${files.join('')}</div>` : ''}${note}<p class="error" role="alert"></p>
      <div class="stack">${reminder}${importButton}${actions}</div>`,
    mount(sheet) {
      loadPinned(trip);
      const editable = () => canEditContent(trip, 'bookings');
      sheet.querySelector('[data-copy]')?.addEventListener('click', async event => {
        try { await navigator.clipboard.writeText(event.currentTarget.dataset.copy); announce(t('codeCopied')); } catch { /* the code is on screen to copy by hand */ }
      });
      sheet.querySelector('[data-booking-edit]')?.addEventListener('click', () => { if (editable()) editBooking(trip, booking.id); });
      sheet.querySelector('[data-booking-import]')?.addEventListener('click', () => { if (editable()) editBooking(trip, '', { startImport: true, forTask: booking.id }); });
      sheet.querySelector('[data-booking-leave]')?.addEventListener('click', async () => {
        if (!editable() || !confirm(tf('leaveBookingPrompt', { booking: booking.title }))) return;
        let done = false;
        await saving(sheet, async () => { await leaveBooking(trip, booking, myId); done = true; });
        if (!done) return;
        announce(t('removedFromBooking'));
        if (!closeSheet()) render();
      });
      sheet.querySelector('[data-booking-delete]')?.addEventListener('click', async () => {
        const others = journey && trip.shared && travelersOf(trip, booking).some(id => id !== myId);
        if (!editable() || !confirm(tf(others ? 'deleteForEveryonePrompt' : 'deleteBookingPrompt', { booking: booking.title }))) return;
        let done = false;
        await saving(sheet, async () => { await deleteBooking(trip, booking); done = true; });
        if (!done) return;
        announce(t('bookingDeleted'));
        if (!closeSheet()) render();
      });
    }
  };
}
