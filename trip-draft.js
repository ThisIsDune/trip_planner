import { id } from './model.js';

export const bookingCategories = ['transport', 'stay', 'attraction'];
const currencies = new Set(Intl.supportedValuesOf('currency'));

export function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 85.051129
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function check(condition, path) {
  if (!condition) throw new Error(path);
}
function record(value, path) {
  check(value && typeof value === 'object' && !Array.isArray(value), path);
  return value;
}
function string(value, path, limit, required = false) {
  if (value == null && !required) return '';
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()), path);
  return value.trim();
}
function date(value, path, start = '', end = '9999-12-31') {
  if (value == null || value === '') return '';
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), path);
  const parsed = new Date(value + 'T00:00:00Z');
  check(Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value && value >= start && value <= end, path);
  return value;
}
function items(value, path) {
  check(Array.isArray(value) && value.length <= 500, path);
  return value;
}

export function readTripDraft(source) {
  const fenced = source.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  let raw;
  try { raw = JSON.parse(fenced?.[1] ?? source); } catch { throw new Error('JSON'); }
  record(raw, 'draft');
  check(raw.version === 1, 'version');
  const name = string(raw.title, 'title', 120, true);
  const destination = string(raw.destination, 'destination', 150);
  const start = date(raw.start, 'start');
  const end = date(raw.end, 'end', start);
  check(start && end, 'start / end');
  const currency = string(raw.currency, 'currency', 3, true).toUpperCase();
  check(currencies.has(currency), 'currency');

  const refs = new Set();
  const stops = items(raw.stops, 'stops').map((value, index) => {
    const path = 'stops[' + index + ']';
    record(value, path);
    const ref = string(value.ref, path + '.ref', 80, true);
    check(!refs.has(ref), path + '.ref');
    refs.add(ref);
    const time = string(value.time, path + '.time', 5);
    check(!time || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time), path + '.time');
    const coordinates = value.latitude != null || value.longitude != null;
    check(!coordinates || validCoordinates(value.latitude, value.longitude), path + '.latitude / longitude');
    return {
      ref, title: string(value.title, path + '.title', 120, true),
      date: date(value.date, path + '.date', start, end), time,
      city: string(value.city, path + '.city', 150),
      address: string(value.address, path + '.address', 250),
      notes: string(value.notes, path + '.notes', 4000),
      latitude: coordinates ? value.latitude : null,
      longitude: coordinates ? value.longitude : null
    };
  });

  const bookingTasks = items(raw.bookingTasks ?? [], 'bookingTasks').map((value, index) => {
    const path = 'bookingTasks[' + index + ']';
    record(value, path);
    check(bookingCategories.includes(value.category), path + '.category');
    const stopRef = string(value.stopRef, path + '.stopRef', 80);
    const itineraryDate = date(value.date, path + '.date', start, end);
    check(!stopRef || (refs.has(stopRef) && !itineraryDate), path + '.stopRef');
    const bookingStart = date(value.bookingStart, path + '.bookingStart');
    return {
      title: string(value.title, path + '.title', 120, true), category: value.category,
      stopRef, date: itineraryDate, bookingStart,
      bookingEnd: date(value.bookingEnd, path + '.bookingEnd', bookingStart),
      notes: string(value.notes, path + '.notes', 4000)
    };
  });
  return { title: name, destination, start, end, currency, stops, bookingTasks };
}

export function tripFromDraft(draft) {
  const { stops, bookingTasks, ...trip } = draft;
  const stopIds = new Map(stops.map(stop => [stop.ref, id()]));
  return {
    ...trip, id: id(), budget: null, expenses: [],
    stops: stops.map(({ ref, ...stop }) => ({ ...stop, id: stopIds.get(ref) })),
    bookings: bookingTasks.map(({ stopRef, ...task }) => ({
      ...task, id: id(), stopId: stopIds.get(stopRef) ?? '',
      status: 'todo', cost: null, reference: '', files: []
    }))
  };
}

export function matchingTasks(trip, draft) {
  return trip.bookings.filter(booking => {
    if (booking.status !== 'todo' || (draft.category && draft.category !== booking.category)) return false;
    const linkedDate = trip.stops.find(stop => stop.id === booking.stopId)?.date || booking.date;
    const start = booking.bookingStart || linkedDate || booking.bookingEnd;
    const end = booking.bookingEnd || start;
    const draftStart = draft.date || draft.endDate;
    const draftEnd = draft.endDate || draftStart;
    return !start || !draftStart || (start <= draftEnd && end >= draftStart);
  });
}
