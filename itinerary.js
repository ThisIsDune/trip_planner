// Itinerary rules shared by the day plan, day map and lead card (IMPLEMENTATION.md §5.3, §6.3).
// Until the Phase 3 data model lands, undated stops play the role of Idea Hub ideas.
import { addDays, daysBetween } from './countdown.js';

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
export const stopBookings = (trip, stop) => trip.bookings.filter(booking => booking.stopId === stop.id);
export const dateBookings = (trip, date) => trip.bookings.filter(booking => !booking.stopId && booking.date === date);
export const ideas = trip => trip.stops.filter(stop => !stop.date);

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
