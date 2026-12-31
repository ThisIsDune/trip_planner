// Itinerary rules shared by the day plan, day map and lead card (IMPLEMENTATION.md §5.3, §6.3).
// Shared trips keep ideas as their own records (trip.ideas). Device trips keep them as undated stops.
import { addDays, daysBetween } from './countdown.js';
import { onBandDay } from './band.js';

const maxDays = 366;

export function tripDays(trip) {
  const count = Math.min(maxDays, Math.max(0, daysBetween(trip.start, trip.end) + 1));
  return Array.from({ length: count }, (_, index) => addDays(trip.start, index));
}

// Timed stops by wall-clock time (earlier position breaks ties), then flexible stops in their saved order.
export function orderStops(stops) {
  const indexed = stops.map((stop, index) => ({ stop, index }));
  const timed = indexed.filter(({ stop }) => stop.time).sort((a, b) => a.stop.time.localeCompare(b.stop.time) || a.index - b.index);
  const flexible = indexed.filter(({ stop }) => !stop.time);
  return [...timed, ...flexible].map(({ stop }) => stop);
}

export const dayStops = (trip, date) => orderStops(trip.stops.filter(stop => stop.date === date));
// Band bookings (journeys, stays, cars) leave the day plan on the days the band shows them.
export const stopBookings = (trip, stop) => trip.bookings.filter(booking => booking.stopId === stop.id && !onBandDay(booking, stop.date));
export const dateBookings = (trip, date) => trip.bookings.filter(booking => !booking.stopId && booking.date === date && !onBandDay(booking, date));

// The day plan's rows (bookings tab, decision 9): untimed bookings first, then the stops in their order with each
// timed booking placed before the first timed stop that starts later. Rows are { stop } or { booking }.
export function dayRows(stops, bookings) {
  const timed = bookings.filter(booking => booking.bookingStartTime).sort((a, b) => a.bookingStartTime.localeCompare(b.bookingStartTime));
  const rows = bookings.filter(booking => !booking.bookingStartTime).map(booking => ({ booking }));
  for (const stop of stops) {
    while (stop.time && timed.length && timed[0].bookingStartTime < stop.time) rows.push({ booking: timed.shift() });
    rows.push({ stop });
  }
  return [...rows, ...timed.map(booking => ({ booking }))];
}
// Ideas available to schedule: a shared idea already on a day is left out until its stop is removed.
export const ideas = trip => trip.ideas ? trip.ideas.filter(idea => !idea.scheduledStopId) : trip.stops.filter(stop => !stop.date);
export const findIdea = (trip, ideaId) => (trip.ideas ?? trip.stops.filter(stop => !stop.date)).find(idea => idea.id === ideaId) ?? null;
export const ideaDay = idea => idea.suggested || '';

// Linked bookings whose reservation is dated differently from the given day: "Check your ticket" (§6.3).
export const ticketDateMismatch = (trip, stop, date = stop.date) =>
  stopBookings(trip, stop).filter(booking => booking.bookingStart && booking.bookingStart !== date);

// Bookings dated outside the trip after its dates shrank. They keep their reservation dates.
export function outsideTrip(trip, booking) {
  const day = booking.bookingStart || booking.date;
  return Boolean(day) && (day < trip.start || day > trip.end) && !trip.stops.some(stop => stop.id === booking.stopId);
}

// Shrinking a trip moves these stops back to Idea Hub (§6.3).
export const stopsOutside = (trip, start, end) => trip.stops.filter(stop => stop.date && (stop.date < start || stop.date > end));

// The flexible stops of a day in their new order after a move up or down, or null when nothing would change.
export function flexibleOrder(trip, stopId, offset) {
  const stops = moveFlexibleStop(trip, stopId, offset);
  if (!stops) return null;
  const date = trip.stops.find(stop => stop.id === stopId).date;
  return stops.filter(stop => stop.date === date && !stop.time).map(stop => stop.id);
}

const cityOf = stops => stops.map(stop => stop.city?.trim()).filter(Boolean);

// { city } for a single-city day, { from, to } for a transfer day, inherited from earlier days when empty.
export function dayContext(trip, date) {
  const cities = cityOf(dayStops(trip, date));
  if (cities.length) {
    const from = cities[0], to = cities.at(-1);
    return from.toLowerCase() === to.toLowerCase() ? { city: from } : { from, to, city: to };
  }
  const days = tripDays(trip);
  const index = days.indexOf(date);
  for (let day = index - 1; day >= 0; day--) {
    const earlier = cityOf(dayStops(trip, days[day]));
    if (earlier.length) return { city: earlier.at(-1) };
  }
  for (let day = index + 1; day < days.length; day++) {
    const later = cityOf(dayStops(trip, days[day]));
    if (later.length) return { city: later[0] };
  }
  return { city: trip.destination?.trim() ?? '' };
}

export function ideasForCity(trip, city) {
  const wanted = city?.trim().toLowerCase();
  return ideas(trip).filter(idea => !wanted || idea.city?.trim().toLowerCase() === wanted);
}

// Picks the stop the lead card describes and the single action it offers.
// type: timed | transfer | departure | flexible | open | empty
// action: ticket | booking | map | ideas | add
export function leadCard(trip, date, { today = '', now = '' } = {}) {
  const stops = dayStops(trip, date);
  const context = dayContext(trip, date);
  const dayIndex = tripDays(trip).indexOf(date) + 1;
  if (!stops.length) {
    const matching = ideasForCity(trip, context.city);
    return matching.length
      ? { type: 'open', action: 'ideas', context, ideas: matching, dayIndex }
      : { type: 'empty', action: 'add', context, dayIndex };
  }
  const upcoming = date === today && now ? stops.find(stop => stop.time && stop.time >= now) : null;
  const stop = upcoming ?? stops[0];
  const bookings = stopBookings(trip, stop);
  const booking = bookings.find(item => item.files?.length) ?? bookings[0] ?? null;
  const file = booking?.files?.[0] ?? null;
  const next = stops[stops.indexOf(stop) + 1] ?? null;
  const timed = stops.some(item => item.time);
  const type = !timed ? 'flexible'
    : date === trip.end && trip.start !== trip.end ? 'departure'
    : booking?.category === 'transport' ? 'transfer'
    : 'timed';
  const action = file ? 'ticket' : booking ? 'booking' : 'map';
  return { type, action, context, stop, booking, file, next, count: stops.length, dayIndex };
}

// Flexible stops can be reordered; timed stops follow their time. Returns the trip's new stop array or null.
export function moveFlexibleStop(trip, stopId, offset) {
  const stop = trip.stops.find(item => item.id === stopId);
  if (!stop || stop.time) return null;
  const siblings = trip.stops.filter(item => item.date === stop.date && !item.time);
  const target = siblings[siblings.indexOf(stop) + offset];
  if (!target) return null;
  const stops = [...trip.stops];
  const from = stops.indexOf(stop), to = stops.indexOf(target);
  [stops[from], stops[to]] = [stops[to], stops[from]];
  return stops;
}

export const norm = value => value?.trim().toLowerCase() ?? '';

// The trip's cities in itinerary order, then cities that appear only on ideas.
export function cities(trip) {
  const seen = new Map();
  const add = city => { if (city?.trim() && !seen.has(norm(city))) seen.set(norm(city), city.trim()); };
  [...trip.stops].filter(stop => stop.date).sort((a, b) => a.date.localeCompare(b.date)).forEach(stop => add(stop.city));
  ideas(trip).forEach(idea => add(idea.city));
  return [...seen.values()];
}

// day: '' (all), 'any' (no suggested day) or an ISO date (suggested for that day).
export function filterIdeas(list, { city = '', day = '' } = {}) {
  return list.filter(idea => (!city || norm(idea.city) === norm(city))
    && (!day || (day === 'any' ? !ideaDay(idea) : ideaDay(idea) === day)));
}
