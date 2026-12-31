// Itinerary (design screens 1–5, 45) and Day map (6, 8).
import { dateBookings, dayContext, dayRows, dayStops, ideasForCity, leadCard, moveFlexibleStop, stopBookings, ticketDateMismatch, tripDays } from '../itinerary.js';
import { isLocated, mountDayMap } from '../day-map.js';
import { href } from '../router.js';
import { state, t, tf, e, dates, dayText, weekday, dayOfMonth, formatTime, today, announce, render, avatar } from '../ui.js';
import { editBooking, editStop, editTrip } from '../editors.js';
import { kindOf } from '../booking-kinds.js';
import { canEditContent } from '../sharing.js';
import { reorderStop } from '../plan.js';
import { sheet as stopSheet } from './stop.js';
import { account } from '../sync.js';
import { bandItems, waitNote, waitWording } from '../band.js';
import { durationText, zoneLabel } from '../times.js';
import { isJourney, journeyTitle, myMemberId } from '../travelers.js';

// Picks the selected day: the URL, then the day last viewed in this trip, then today if within the trip, else the start.
export function selectedDay(trip, requested) {
  const days = tripDays(trip);
  const remembered = state.days.get(trip.id);
  const day = [requested, remembered, today()].find(value => value && days.includes(value)) ?? days[0];
  state.days.set(trip.id, day);
  return day;
}

const fileKind = file => file.type?.startsWith('image/') ? 'qr' : 'pdf';
const ticketHref = (trip, file) => href('ticket', { tripId: trip.id, fileId: file.id });
const bookingHref = (trip, booking) => href('booking', { tripId: trip.id, bookingId: booking.id });
const arrow = '<span class="arrow" aria-hidden="true">→</span>';

function contextLabel(context) {
  return context.from ? tf('cityToCity', { from: context.from, to: context.to }) : context.city;
}

function lead(trip, day) {
  const card = leadCard(trip, day, { today: today(), now: new Date().toTimeString().slice(0, 5) });
  const typeLabel = { timed: t('typeTimed'), transfer: t('typeTransfer'), departure: t('typeDeparture'), flexible: t('typeFlexible'), open: t('typeOpen'), empty: tf('dayN', { n: card.dayIndex }) }[card.type];
  const label = [contextLabel(card.context), typeLabel].filter(Boolean).map(e).join(' <span aria-hidden="true">/</span> ');
  let big, title = '', note = '';
  if (card.type === 'open') {
    big = tf('dayIn', { city: card.context.city });
    title = t('chooseIdea');
    note = tf('ideasIn', { n: card.ideas.length, city: card.context.city });
  } else if (card.type === 'empty') {
    big = t('dayOpen');
    title = t('addStopOrIdea');
    note = t('setTimeLater');
  } else if (card.type === 'flexible') {
    big = card.stop.title;
    title = t('anyTimeToday');
    note = card.count > 1 ? tf('stopsInOrder', { n: card.count }) : '';
  } else {
    big = card.stop.time ? formatTime(card.stop.time) : card.stop.title;
    title = card.stop.time ? card.stop.title : '';
    note = card.file ? t(fileKind(card.file) === 'qr' ? 'qrSavedOffline' : 'pdfSavedOffline')
      : card.next?.time ? tf('nextAt', { title: card.next.title, time: formatTime(card.next.time) })
      : card.booking?.title ?? '';
  }
  const action = {
    ticket: () => `<a class="lead-action" href="${ticketHref(trip, card.file)}">${t('openTicket')}${arrow}</a>`,
    booking: () => `<a class="lead-action" href="${bookingHref(trip, card.booking)}">${t('bookingDetails')}${arrow}</a>`,
    map: () => `<a class="lead-action" href="${href('map', { tripId: trip.id }, { date: day })}">${t('viewDayMap')}${arrow}</a>`,
    ideas: () => `<a class="lead-action" href="${href('ideas', { tripId: trip.id }, { city: card.context.city })}">${t('browseIdeas')}${arrow}</a>`,
    add: () => `<button type="button" class="lead-action plan-edit" data-action="stop-day" data-id="${e(day)}">+ ${t('addAStop')}${arrow}</button>`
  }[card.action]();
  return `<section class="lead" aria-label="${e(dayText(day))}">
    <div class="lead-body"><p class="lead-label">${label}</p>
      <p class="lead-big${card.stop?.time && card.type !== 'flexible' ? ' time' : ''}">${e(big)}</p>
      ${title ? `<p class="lead-title">${e(title)}</p>` : ''}${note ? `<p class="lead-note">${e(note)}</p>` : ''}</div>
    ${action}</section>`;
}

// Where a stop row leads (§5.3): its ticket, its booking, Set location when unresolved, otherwise stop details.
function stopRow(trip, stop) {
  const bookings = stopBookings(trip, stop);
  const file = bookings.flatMap(booking => booking.files ?? [])[0];
  const hint = ticketDateMismatch(trip, stop).length ? `<span class="hint">${t('ticketDateDiffers')}</span>` : '';
  const label = `<span class="row-label">${e(stop.time ? formatTime(stop.time) : t('flexible'))}</span><span class="row-title">${e(stop.title)}${hint}</span>${arrow}`;
  const query = { date: stop.date };
  if (file) return `<li><a class="row" href="${ticketHref(trip, file)}">${label}</a></li>`;
  if (bookings[0]) return `<li><a class="row" href="${bookingHref(trip, bookings[0])}">${label}</a></li>`;
  if (!bookings[0] && !isLocated(stop) && canEditContent(trip, 'plan')) return `<li><a class="row" href="${href('location', { tripId: trip.id, stopId: stop.id }, query)}">${label}</a></li>`;
  return `<li><a class="row" href="${href('stop', { tripId: trip.id, stopId: stop.id }, query)}">${label}</a></li>`;
}

// The day's band: flights, trains, ferries, check-ins and car rentals in time order, each opening its booking sheet.
const withoutTrailingComma = text => text.replace(/[,，]\s*$/, '');
function bandFaces(trip, ids, myId) {
  if (!ids.length) return '';
  const faces = ids.map(id => {
    const member = trip.members.find(item => item.id === id);
    const mine = id === myId;
    const face = avatar({ ...member, name: mine ? account.user?.user_metadata?.full_name || t('you') : member?.name });
    return mine ? `<span class="face-me">${face}</span>` : face;
  }).join('');
  return ` <span class="avatars">${faces}</span>`;
}

function bandTitle(trip, item, myId) {
  const { booking, moment } = item;
  if (!isJourney(booking)) return `${booking.kind === 'car_rental' ? '🚗' : '🛏'} ${e(booking.title)}`;
  const label = moment === 'depart' ? `🛫 ${t('bandDeparts')}`
    : booking.kind === 'flight' ? `🛬 ${t('bandLands')}` : `${{ ferry: '⛴', bus: '🚌' }[booking.kind] ?? '🚆'} ${t('bandArrives')}`;
  return `${label}${bandFaces(trip, item.who, myId)}`;
}

function bandDetail(item) {
  const { booking, moment } = item;
  if (isJourney(booking)) return journeyTitle(booking);
  // A car's pick-up and return places (bookings tab, decision 8); older rentals only have a city.
  const place = moment === 'pickup' ? booking.from || booking.city : booking.to || booking.from || booking.city;
  if (booking.kind === 'car_rental') return withoutTrailingComma(tf(moment === 'pickup' ? 'pickUp' : 'returnCar', { city: place ?? '' }));
  return t(moment === 'checkin' ? 'checkIn' : 'checkOut');
}

// "2h 35m until Leo lands", "1h 25m before your train with Maya": the gap to the next journey heading the same way.
function waitText(wait, myId, nameOf) {
  const { key, names } = waitWording(wait, myId);
  const list = new Intl.ListFormat(state.locale, { type: 'conjunction' }).format(names.map(id => id === myId ? t('youInList') : nameOf(id)));
  return tf(key, { time: durationText(wait.minutes, state.locale), names: list, kind: t((wait.kind || 'flight') + 'Word') });
}

// A flight's time is local to its airport, so it carries the zone on a small line below ("GMT", "ET").
function bandZone(item, day) {
  if (item.booking.kind !== 'flight') return '';
  const zone = zoneLabel(item.moment === 'depart' ? item.booking.from : item.booking.to, day, item.time);
  return zone ? `<small class="band-zone">${e(zone)}</small>` : '';
}

export function bandHtml(trip, day) {
  const myId = myMemberId(trip, account.user?.id);
  const items = bandItems(trip, day, myId);
  if (!items.length) return '';
  const nameOf = id => trip.members.find(member => member.id === id)?.name || t('traveler');
  const rows = items.map((item, index) => {
    const wait = waitNote(items, index);
    const note = wait ? e(waitText(wait, myId, nameOf)) : '';
    return `<a class="band-row" href="${bookingHref(trip, item.booking)}"><span class="band-time">${item.time ? e(formatTime(item.time)) + bandZone(item, day) : ''}</span>
      <span class="band-dot${item.mine ? ' mine' : ''}" aria-hidden="true"></span>
      <span class="band-text"><b>${bandTitle(trip, item, myId)}</b><span>${e(bandDetail(item))}</span></span>${note ? `<span class="band-gap">${note}</span>` : ''}</a>`;
  }).join('');
  return `<nav class="band" aria-label="${e(dayText(day))}">${rows}</nav>`;
}

// A ticket or table on the day but not under a stop shows at its time; one without a time goes first (decision 9).
function looseRow(trip, booking) {
  const label = booking.bookingStartTime ? formatTime(booking.bookingStartTime) : t('kindTile_' + kindOf(booking));
  return `<li><a class="row" href="${bookingHref(trip, booking)}"><span class="row-label">${e(label)}</span><span class="row-title">${e(booking.title)}</span>${arrow}</a></li>`;
}

export function itineraryView(trip, route) {
  const day = selectedDay(trip, route.query.date);
  const stops = dayStops(trip, day);
  const loose = dateBookings(trip, day);
  const strip = tripDays(trip).map(value => `<a href="${href('itinerary', { tripId: trip.id }, { date: value })}" data-replace class="date-chip"
    ${value === day ? 'aria-current="date"' : ''} aria-label="${e(dayText(value))}"><span>${e(weekday(value))}</span><strong>${e(dayOfMonth(value))}</strong></a>`).join('');
  const open = !stops.length ? ideasForCity(trip, dayContext(trip, day).city) : [];
  const list = stops.length || loose.length
    ? `<div class="section-head"><h2>${t('dayPlan')}</h2><a class="pill mist" href="${href('map', { tripId: trip.id }, { date: day })}">${t('dayMapButton')}</a></div>
      <ul class="rows">${dayRows(stops, loose).map(row => row.stop ? stopRow(trip, row.stop) : looseRow(trip, row.booking)).join('')}</ul>`
    : open.length
      ? `<div class="section-head"><h2>${t('savedIdeas')}</h2><a class="pill mist" href="${href('ideas', { tripId: trip.id }, { city: dayContext(trip, day).city })}">${t('ideaHub')}</a></div>
        <ul class="rows">${open.map(idea => `<li><a class="row" href="${href('scheduleIdea', { tripId: trip.id, ideaId: idea.id })}"><span class="row-label">${t('idea')}</span><span class="row-title">${e(idea.title)}</span>${arrow}</a></li>`).join('')}</ul>`
      : `<div class="section-head"><h2>${t('dayPlan')}</h2><a class="pill mist" href="${href('map', { tripId: trip.id }, { date: day })}">${t('dayMapButton')}</a></div>`;
  return {
    html: `<div class="trip-head"><div><h1 class="display">${e(trip.title)}</h1><p class="muted">${e(dates(trip))}</p></div>${`<button type="button" class="pill mist small" data-action="edit-trip">${t('editTrip')}</button>`}</div>
      <nav class="date-strip" aria-label="${t('itineraryDate')}">${strip}</nav>
      ${bandHtml(trip, day)}${lead(trip, day)}${list}
      <a class="pill mist" href="${href('ideas', { tripId: trip.id })}">${t('browseSavedIdeas')}</a>`,
    mount(root) {
      root.querySelector('.date-strip [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  };
}

let editingOrder = false;
export const resetMap = () => { editingOrder = false; };

export function mapView(trip, route) {
  const day = selectedDay(trip, route.query.date);
  const stops = dayStops(trip, day);
  const mapped = stops.filter(isLocated).length;
  const missing = stops.length - mapped;
  const offline = !navigator.onLine;
  const rows = stops.map((stop, index) => {
    const bookings = stopBookings(trip, stop);
    const file = bookings.flatMap(booking => booking.files ?? [])[0];
    const detail = [stop.time ? formatTime(stop.time) : t('anyTime'), file ? t(fileKind(file) === 'qr' ? 'qrSaved' : 'pdfSaved') : ''].filter(Boolean).join('  /  ');
    const action = editingOrder
      ? stop.time ? '' : `<span class="order">${[['moveUp', 'move-up', -1], ['moveDown', 'move-down', 1]].filter(([, , offset]) => moveFlexibleStop(trip, stop.id, offset))
          .map(([key, action]) => `<button type="button" class="quiet" data-action="${action}" data-id="${e(stop.id)}">${t(key)}</button>`).join('')}</span>`
      : file ? `<a class="quiet-link" href="${ticketHref(trip, file)}">${t('ticket')}</a>`
      : isLocated(stop) || !canEditContent(trip, 'plan') ? `<a class="quiet-link" href="${href('stop', { tripId: trip.id, stopId: stop.id }, { date: day })}" aria-label="${e(t('stopDetails') + ' · ' + stop.title)}">›</a>`
      : `<a class="quiet-link" href="${href('location', { tripId: trip.id, stopId: stop.id }, { date: day })}">${t('setLocation')}</a>`;
    return `<li data-stop-card="${e(stop.id)}" tabindex="-1"><span class="stop-number${isLocated(stop) ? '' : ' unresolved'}">${index + 1}</span>
      <div><strong>${e(stop.title)}</strong><span class="muted">${e(detail)}</span></div>${action}</li>`;
  }).join('');
  const context = dayContext(trip, day);
  return {
    html: `<div class="trip-head"><div><h1>${e(context.city || trip.title)}</h1><p class="muted">${e(dayText(day))}  /  ${t('dayMapButton')}</p></div>
        <a class="pill mist" href="${href('itinerary', { tripId: trip.id }, { date: day })}">‹ ${t('dayPlan')}</a></div>
      ${offline ? `<section class="offline-card"><h2>${t('mapUnavailable')}</h2><p>${t('mapUnavailableHelp')}</p><button type="button" class="primary" data-action="retry-map">${t('retryMap')}</button></section>`
        : stops.length ? `<div class="day-map" role="group" aria-label="${t('dayMap')}" data-day-map></div><p class="muted map-caption">${e(missing ? tf('mappedCount', { mapped, missing }) : tf('allMapped', { mapped }))}</p>` : ''}
      ${stops.length ? `<ol class="map-list">${rows}</ol>` : `<p class="empty">${t('noStops')}</p>`}
      <div class="actions-row">${stops.filter(stop => !stop.time).length > 1 ? `<button type="button" class="mist plan-edit" data-action="edit-order" aria-pressed="${editingOrder}">${t(editingOrder ? 'doneOrder' : 'editOrder')}</button>` : ''}
        <button type="button" class="primary plan-edit" data-action="stop-day" data-id="${e(day)}">+ ${t('addStop')}</button></div>`,
    mount(root) {
      const map = root.querySelector('[data-day-map]');
      return map ? mountDayMap(map, stops, t) : undefined;
    }
  };
}

async function move(trip, stopId, offset, control) {
  if (!moveFlexibleStop(trip, stopId, offset) || state.busy) return;
  state.busy = true;
  try {
    await reorderStop(trip, stopId, offset);
    render();
    announce(t('saved'));
    document.querySelector(`[data-action="${control}"][data-id="${CSS.escape(stopId)}"]`)?.focus();
  } catch (error) { announce(t(error.code ?? 'saveError')); }
  finally { state.busy = false; }
}

export const sheet = stopSheet;

export const actions = {
  'edit-trip': trip => editTrip(trip),
  stop: (trip, id) => editStop(trip, id),
  'stop-day': (trip, id) => editStop(trip, '', id),
  booking: (trip, id) => editBooking(trip, id),
  'retry-map': () => render(),
  'edit-order': () => { editingOrder = !editingOrder; render(); document.querySelector('[data-action="edit-order"]')?.focus(); },
  'move-up': (trip, id) => move(trip, id, -1, 'move-up'),
  'move-down': (trip, id) => move(trip, id, 1, 'move-down'),
  'map-stop': (trip, id, control) => {
    const cards = [...document.querySelectorAll('[data-stop-card]')];
    const card = cards.find(item => item.dataset.stopCard === id);
    for (const item of cards) item.classList.toggle('selected', item === card);
    for (const marker of document.querySelectorAll('[data-action="map-stop"]')) marker.setAttribute('aria-pressed', String(marker.dataset.id === id));
    if (control.classList.contains('map-pin')) { card?.scrollIntoView({ block: 'nearest' }); card?.focus({ preventScroll: true }); }
  }
};
