// Stop details, Move, Remove and Set location sheets (IMPLEMENTATION.md §5.3, design screens 9–12 and 45; stop details
// is a design gap built from the field-row list). Each is a route over the itinerary or day map.
import { dayContext, stopBookings, ticketDateMismatch, tripDays } from '../itinerary.js';
import { findPlaces, isLocated } from '../day-map.js';
import { validCoordinates } from '../trip-draft.js';
import { href } from '../router.js';
import { state, t, tf, e, dateText, dayText, formatTime, announce, navigate, goBack, sheetHead } from '../ui.js';
import { canEditContent } from '../sharing.js';
import { moveStop, removeStop, saveStop } from '../plan.js';
import { editStop } from '../editors.js';

const row = (label, value, aside = '') => `<li><div><strong>${label}</strong>${value ? `<span class="muted">${value}</span>` : ''}</div>${aside ? `<span class="aside">${aside}</span>` : ''}</li>`;
const when = stop => [dayText(stop.date), stop.time ? formatTime(stop.time) : t('flexible')].join('  /  ');
const missing = () => ({ html: sheetHead(t('notAvailable')) + `<p class="muted">${t('stopMissing')}</p>` });
const reservation = booking => [booking.bookingStart, booking.bookingEnd].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).map(dateText).join(' – ');

// Runs a save with the sheet locked; failures keep the sheet and its input (§4.3).
export async function saving(sheet, task) {
  if (state.busy) return;
  state.busy = true;
  const error = sheet.querySelector('.error');
  const controls = [...sheet.querySelectorAll('button, input, select, textarea')].filter(control => !control.disabled);
  controls.forEach(control => { control.disabled = true; });
  try { await task(); }
  catch (cause) { if (error) error.textContent = t(cause.code ?? cause.message ?? 'saveError'); else announce(t('saveError')); }
  finally { controls.forEach(control => { control.disabled = false; }); state.busy = false; }
}

function details(trip, stop) {
  const bookings = stopBookings(trip, stop);
  const mismatched = new Set(ticketDateMismatch(trip, stop).map(booking => booking.id));
  const rows = [
    row(t('when'), e(when(stop))),
    stop.city ? row(t('city'), e(stop.city)) : '',
    stop.address ? row(t('address'), e(stop.address)) : '',
    row(t('location'), e(isLocated(stop) ? t('mapped') : t('needsPin')),
      canEditContent(trip, 'plan') ? `<a class="quiet-link plan-edit" href="${href('location', { tripId: trip.id, stopId: stop.id }, { date: stop.date })}" data-replace>${t('setLocation')}</a>` : ''),
    ...bookings.map(booking => row(e(booking.title), e([t(booking.status === 'booked' ? 'booked' : 'todo'), reservation(booking)].filter(Boolean).join('  /  ')),
      (mismatched.has(booking.id) ? `<span class="hint">${t('ticketDateDiffers')}</span> ` : '') +
      `<a class="quiet-link" href="${href('booking', { tripId: trip.id, bookingId: booking.id })}" aria-label="${e(t('bookingDetails') + ' · ' + booking.title)}">›</a>`)),
    stop.notes ? row(t('notes'), e(stop.notes)) : ''
  ].join('');
  return {
    html: sheetHead(e(stop.title), e(dayContext(trip, stop.date).city || '')) + `<ul class="field-rows">${rows}</ul>
      <div class="stack plan-edit">
        <button type="button" class="primary wide" data-stop-edit>${t('edit')}</button>
        <a class="pill mist wide" href="${href('move', { tripId: trip.id, stopId: stop.id }, { date: stop.date })}" data-replace>${t('moveStop')}</a>
        <a class="pill mist wide danger-text" href="${href('remove', { tripId: trip.id, stopId: stop.id }, { date: stop.date })}" data-replace>${t('removeStop')}</a>
      </div>`,
    mount(sheet) {
      sheet.querySelector('[data-stop-edit]')?.addEventListener('click', () => editStop(trip, stop.id));
    }
  };
}

function move(trip, stop) {
  const days = tripDays(trip);
  const options = days.map(day => `<option value="${day}" ${day === stop.date ? 'selected' : ''}>${e(dayText(day))}${day === stop.date ? ' · ' + e(t('currentDay')) : ''}</option>`).join('');
  const check = date => {
    const bookings = ticketDateMismatch(trip, stop, date);
    return bookings.length ? `<section class="explainer ticket-check" role="status"><h3>${t('checkTicket')}</h3>
      <p>${bookings.map(booking => e(tf('ticketDated', { title: booking.title, date: dateText(booking.bookingStart) }))).join('<br>')}</p>
      <button type="button" class="lime" data-keep-day>${t('keepOriginalDay')}</button></section>` : '';
  };
  return {
    html: sheetHead(t('moveStop'), e(stop.title)) + `<form class="form-fields" novalidate>
      <ul class="field-rows">${row(t('currentlyOn'), e(when(stop)))}</ul>
      <label>${t('newDay')}<select name="date">${options}</select></label>
      <label>${t('startTime')}<input name="time" type="time" value="${e(stop.time)}"><span class="muted">${t('startTimeHelp')}</span></label>
      <div data-check>${check(stop.date)}</div>
      <p class="error" role="alert"></p>
      <div class="stack"><button class="primary wide" type="submit">${t('moveStop')}</button>
        <a class="pill mist wide" href="${href('stop', { tripId: trip.id, stopId: stop.id }, { date: stop.date })}" data-replace>${t('cancel')}</a></div>
    </form>`,
    mount(sheet) {
      const form = sheet.querySelector('form');
      const slot = sheet.querySelector('[data-check]');
      const update = () => {
        slot.innerHTML = check(form.elements.date.value);
        slot.querySelector('[data-keep-day]')?.addEventListener('click', () => { form.elements.date.value = stop.date; update(); form.elements.date.focus(); });
      };
      form.elements.date.addEventListener('change', update);
      update();
      form.addEventListener('submit', event => {
        event.preventDefault();
        const { date, time } = Object.fromEntries(new FormData(form));
        if (date === stop.date && time === (stop.time ?? '')) { goBack(href('itinerary', { tripId: trip.id }, { date })); return; }
        void saving(sheet, async () => {
          await moveStop(trip, stop, date, time);
          state.days.set(trip.id, date);
          navigate(href('itinerary', { tripId: trip.id }, { date }), { replace: true });
          announce(tf('movedTo', { day: dayText(date) }));
        });
      });
    }
  };
}

function remove(trip, stop) {
  const bookings = stopBookings(trip, stop);
  const fromIdea = Boolean(stop.sourceIdeaId);
  return {
    html: sheetHead(t('removeStop'), e(stop.title)) + `<form class="form-fields">
      <ul class="field-rows">
        ${row(t('removes'), e(t('removesWhat')))}
        ${row(t('keeps'), e(bookings.length ? tf('keepsBookings', { list: bookings.map(booking => booking.title).join(', '), day: dayText(stop.date) }) : t('keepsNothing')))}
      </ul>
      ${fromIdea ? `<p class="muted">${t('ideaReturns')}</p>`
        : `<label class="check"><input type="checkbox" name="keepIdea">${t('keepAsIdea')}</label>`}
      <p class="error" role="alert"></p>
      <div class="stack"><button class="danger wide" type="submit">${t('removeStop')}</button>
        <a class="pill mist wide" href="${href('stop', { tripId: trip.id, stopId: stop.id }, { date: stop.date })}" data-replace>${t('cancel')}</a></div>
    </form>`,
    mount(sheet) {
      const form = sheet.querySelector('form');
      form.addEventListener('submit', event => {
        event.preventDefault();
        void saving(sheet, async () => {
          await removeStop(trip, stop, { keepIdea: Boolean(form.elements.keepIdea?.checked) });
          navigate(href('itinerary', { tripId: trip.id }, { date: stop.date }), { replace: true });
          announce(t('stopRemoved'));
        });
      });
    }
  };
}

// Set location (design screen 7): search on user action only, confirm a candidate, or enter coordinates (§6.3, §8.4).
function location(trip, stop) {
  const query = [stop.address || stop.title, stop.city].filter(Boolean).join(', ');
  return {
    html: sheetHead(t('setLocation'), e(stop.title)) + `<form class="form-fields" data-search>
      <label>${t('placeSearch')}<input name="query" value="${e(query)}" maxlength="250" autocomplete="off"></label>
      <button class="primary wide" type="submit">${t('findLocation')}</button>
      <p class="muted" data-place-status role="status"></p>
      <ul class="field-rows place-candidates"></ul>
      <a class="muted" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap · Photon</a>
    </form>
    <details><summary>${t('mapCoordinates')}</summary><form class="form-fields" data-manual novalidate>
      <div class="field-row"><label>${t('latitude')}<input name="latitude" type="number" step="any" min="-85.051129" max="85.051129" value="${e(stop.latitude ?? '')}"></label>
        <label>${t('longitude')}<input name="longitude" type="number" step="any" min="-180" max="180" value="${e(stop.longitude ?? '')}"></label></div>
      <button class="mist wide" type="submit">${t('saveCoordinates')}</button></form></details>
    <p class="error" role="alert"></p>
    <button type="button" class="mist wide" data-keep>${t('keepUnresolved')}</button>`,
    mount(sheet) {
      const search = sheet.querySelector('[data-search]');
      const status = sheet.querySelector('[data-place-status]');
      const list = sheet.querySelector('.place-candidates');
      const controller = new AbortController();
      sheet.addEventListener('close', () => controller.abort(), { once: true });
      const back = () => goBack(href('map', { tripId: trip.id }, { date: stop.date }));
      const save = (values, message) => saving(sheet, async () => {
        await saveStop(trip, stop, { ...stop, ...values });
        back();
        announce(t(message));
      });
      search.addEventListener('submit', async event => {
        event.preventDefault();
        const text = search.elements.query.value.trim();
        if (!text) { status.textContent = t('placeQuery'); return; }
        status.textContent = t('placeSearching');
        list.replaceChildren();
        try {
          const places = await findPlaces(text, controller.signal);
          status.textContent = t(places.length ? 'placeChoose' : 'placeNone');
          list.innerHTML = places.map((place, index) => row(e(place.label), '', `<button type="button" class="mist" data-choose="${index}">${t('choose')}</button>`)).join('');
          list.querySelectorAll('[data-choose]').forEach(button => button.addEventListener('click', () => {
            const place = places[Number(button.dataset.choose)];
            void save({ address: place.label.slice(0, 250), latitude: place.latitude, longitude: place.longitude }, 'placeSelected');
          }));
        } catch (error) {
          if (!controller.signal.aborted) status.textContent = t(error.message === 'placeWait' ? 'placeWait' : 'placeFailed');
        }
      });
      sheet.querySelector('[data-manual]').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.target;
        const latitude = form.elements.latitude.value === '' ? null : Number(form.elements.latitude.value);
        const longitude = form.elements.longitude.value === '' ? null : Number(form.elements.longitude.value);
        if ((latitude !== null || longitude !== null) && !validCoordinates(latitude, longitude)) {
          sheet.querySelector('.error').textContent = t('invalidCoordinates');
          return;
        }
        void save({ latitude, longitude }, 'saved');
      });
      sheet.querySelector('[data-keep]').addEventListener('click', back);
    }
  };
}

export function sheet(trip, route) {
  const stop = trip.stops.find(item => item.id === route.params.stopId && item.date);
  if (!stop) return missing();
  if (route.sheet === 'stop') return details(trip, stop);
  if (!canEditContent(trip, 'plan')) return details(trip, stop);
  // Form sheets keep their input when a background refresh re-renders the page.
  const view = { move, remove, location }[route.sheet]?.(trip, stop);
  return view ? { ...view, static: true } : null;
}
