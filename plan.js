// Itinerary and Idea Hub changes for both kinds of trip (IMPLEMENTATION.md §6.3).
// Device trips are edited in place and saved to this browser. Shared trips are written through Supabase, with
// client IDs and record versions, and the screen is refreshed from the next snapshot (§4.3).
import { id } from './model.js';
import { persist } from './ui.js';
import { ApiError, insertRow, deleteRow, rpc, updateVersioned } from './api.js';
import { refreshTrip } from './sync.js';
import { flexibleOrder, moveFlexibleStop, stopsOutside } from './itinerary.js';

const stopColumns = 'id, version';
const place = values => ({
  title: values.title.trim(), city: (values.city ?? '').trim(), address: (values.address ?? '').trim(),
  notes: values.notes ?? '', latitude: values.latitude ?? null, longitude: values.longitude ?? null
});
const refreshed = trip => refreshTrip(trip.id, { force: true });

// values: { title, date, time, city, address, notes, latitude, longitude }. A stop's day changes through moveStop.
export async function saveStop(trip, stop, values) {
  const fields = { ...place(values), time: values.time ?? '' };
  if (!trip.shared) {
    const item = stop ? { ...stop, ...fields } : { ...fields, id: id(), date: values.date };
    await persist({ ...trip, stops: stop ? trip.stops.map(old => old.id === stop.id ? item : old) : [...trip.stops, item] });
    return item;
  }
  const row = { ...fields, time: fields.time || null };
  const saved = stop
    ? await updateVersioned('stop', stop.id, stop.version, row, stopColumns)
    : await insertRow('stop', { ...row, id: id(), trip_id: trip.id, date: values.date }, stopColumns);
  await refreshed(trip);
  return saved;
}

export async function moveStop(trip, stop, date, time) {
  if (!trip.shared) {
    // Moved stops go to the end of their new day, as on the server.
    const moved = { ...stop, date, time };
    await persist({ ...trip, stops: [...trip.stops.filter(item => item.id !== stop.id), moved] });
    return;
  }
  const version = await rpc('move_stop', { p_stop: stop.id, p_version: stop.version, p_date: date, p_time: time });
  await refreshed(trip);
  if (version === null) throw new ApiError('editConflict');
}

// Bookings keep the stop's day. On device trips a kept idea is the same record without a day.
export async function removeStop(trip, stop, { keepIdea = false } = {}) {
  if (!trip.shared) {
    const bookings = trip.bookings.map(item => item.stopId === stop.id ? { ...item, stopId: '', date: item.date || stop.date } : item);
    const stops = keepIdea
      ? trip.stops.map(item => item.id === stop.id ? { ...item, date: '', time: '', suggested: stop.date } : item)
      : trip.stops.filter(item => item.id !== stop.id);
    await persist({ ...trip, stops, bookings });
    return;
  }
  await rpc('remove_stop', { p_stop: stop.id, p_keep_idea: keepIdea });
  await refreshed(trip);
}

export async function reorderStop(trip, stopId, offset) {
  if (!trip.shared) {
    const stops = moveFlexibleStop(trip, stopId, offset);
    if (stops) await persist({ ...trip, stops });
    return;
  }
  const order = flexibleOrder(trip, stopId, offset);
  if (!order) return;
  const date = trip.stops.find(stop => stop.id === stopId).date;
  await rpc('reorder_stops', { p_trip: trip.id, p_date: date, p_ids: order });
  await refreshed(trip);
}

// values: { title, city, address, notes, suggested }
export async function saveIdea(trip, idea, values) {
  const fields = { ...place(values), suggested: values.suggested ?? '' };
  if (!trip.shared) {
    const item = idea ? { ...idea, ...fields } : { ...fields, id: id(), date: '', time: '' };
    await persist({ ...trip, stops: idea ? trip.stops.map(old => old.id === idea.id ? item : old) : [...trip.stops, item] });
    return item;
  }
  const { suggested, ...rest } = fields;
  const row = { ...rest, suggested_date: suggested || null };
  const saved = idea
    ? await updateVersioned('idea', idea.id, idea.version, row, stopColumns)
    : await insertRow('idea', { ...row, id: id(), trip_id: trip.id }, stopColumns);
  await refreshed(trip);
  return saved;
}

export async function deleteIdea(trip, idea) {
  if (!trip.shared) {
    await persist({ ...trip, stops: trip.stops.filter(item => item.id !== idea.id) });
    return;
  }
  await deleteRow('idea', idea.id);
  await refreshed(trip);
}

// Returns { date, existing }. Scheduling twice (a retry, or two travelers at once) keeps one stop (§4.1).
export async function scheduleIdea(trip, idea, date, time) {
  if (!trip.shared) {
    await persist({ ...trip, stops: [...trip.stops.filter(item => item.id !== idea.id), { ...idea, date, time }] });
    return { date, existing: false };
  }
  const result = await rpc('schedule_idea', { p_idea: idea.id, p_date: date, p_time: time, p_stop: id() });
  await refreshed(trip);
  return result;
}

// Changes trip dates. Stops outside the new range go back to Idea Hub; bookings keep their reservation dates.
// For shared trips, returns the trip's new version (null means someone changed the trip first).
export async function setTripDates(trip, start, end) {
  if (!trip.shared) {
    const outside = new Set(stopsOutside(trip, start, end).map(stop => stop.id));
    const stops = trip.stops.map(stop => outside.has(stop.id) ? { ...stop, date: '', time: '', suggested: '' } : stop);
    const bookings = trip.bookings.map(item => outside.has(item.stopId) ? { ...item, stopId: '', date: item.date || trip.stops.find(stop => stop.id === item.stopId).date } : item);
    return { ...trip, start, end, stops, bookings };
  }
  const result = await rpc('set_trip_dates', { p_trip: trip.id, p_version: trip.version, p_start: start, p_end: end });
  return result?.version ?? null;
}

export const importDraft = (request, draft) => rpc('import_draft', { p_request_id: request, p_draft: draft });
