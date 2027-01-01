// Itinerary and Idea Hub changes for both kinds of trip (IMPLEMENTATION.md §6.3).
// Device trips are edited in place and saved to this browser. Shared trips are written through Supabase, with
// client IDs and record versions, and the screen is refreshed from the next snapshot (§4.3).
import { id } from './model.js';
import { persist } from './ui.js';
import { ApiError, insertRow, deleteRow, rpc, updateVersioned, insertOrUpdate } from './api.js';
import { refreshTrip } from './sync.js';
import { deleteFile, removeBookingFiles, uploadFile } from './files.js';
import { isJourney, replacedFiles, travelersOf, writableCodes } from './travelers.js';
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

// Booking fields to database columns. The stop link and itinerary date are one choice: under a stop, on a day, or
// only in Bookings.
export function bookingRow(item) {
  const text = (value, max) => (value ?? '').toString().trim().slice(0, max);
  const party = Number(item.partySize);
  const kind = item.kind || null;
  const placeText = value => (kind === 'flight' ? text(value, 80).toUpperCase() : text(value, 80));
  const number = kind === 'flight' || kind === 'train' || kind === 'bus' ? text(item.number, 40).replace(/\s+/g, ' ').toUpperCase() : text(item.number, 40);
  return {
    title: text(item.title, 120), category: item.category, status: item.status === 'booked' ? 'booked' : 'todo',
    stop_id: item.stopId || null, itinerary_date: item.stopId ? null : item.date || null,
    reservation_start: item.bookingStart || null, reservation_start_time: item.bookingStartTime || null,
    reservation_end: item.bookingEnd || null, reservation_end_time: item.bookingEndTime || null,
    city: text(item.city, 150), address: text(item.address, 250), party_size: Number.isInteger(party) && party >= 1 && party <= 99 ? party : null,
    kind, service_number: number, depart_place: placeText(item.from), arrive_place: placeText(item.to),
    confirmation_code: isJourney(item) ? '' : text(item.reference, 120), provider: text(item.provider, 120),
    booking_url: /^https:\/\//i.test(item.url ?? '') ? item.url.trim().slice(0, 2000) : null, notes: text(item.notes, 4000),
    ...('opensAt' in item ? { opens_at: item.opensAt || null, opens_at_local: item.opensAtLocal || null, opens_zone: item.opensZone || null } : {})
  };
}

// item: the booking as the editor built it; `existing` is the record being edited (or the matched to-do).
// files: { added: [prepared files], removed: [file IDs] }. Device trips keep blobs in this browser; shared trips
// upload each file after the booking row exists, and remove files only after the row is saved.
// fileMember tags added files as that member's personal files (journeys); none means shared files. New personal files
// replace that member's earlier ones once they are uploaded.
// travelers (member IDs) and codes ({ memberId: code }) apply to shared trips only; omit travelers to leave them as they are.
// Each traveler sees and edits only their own code, so only myId's code is ever written.
export async function saveBooking(trip, existing, item, { added = [], removed = [], travelers, codes = {}, myId = '', fileMember = null } = {}) {
  if (!trip.shared) {
    const local = added.map(file => ({ id: id(), name: file.name, type: file.type, blob: file.blob }));
    const saved = { ...item, files: [...(item.files ?? []).filter(file => !removed.includes(file.id)), ...local.map(({ id, name, type }) => ({ id, name, type }))] };
    const bookings = existing ? trip.bookings.map(old => old.id === existing.id ? saved : old) : [...trip.bookings, saved];
    await persist({ ...trip, bookings }, { files: local, remove: removed });
    return saved;
  }
  const row = bookingRow(item);
  const saved = existing
    ? await updateVersioned('booking', existing.id, existing.version, row, stopColumns)
    : await insertRow('booking', { ...row, id: item.id, trip_id: trip.id }, stopColumns);
  try {
    for (const fileId of removed) await deleteFile(trip, fileId);
    if (travelers) {
      // Dropped travelers lose their personal files first; the RPC removes their codes.
      for (const file of existing?.files ?? []) {
        if (file.memberId && !travelers.includes(file.memberId) && !removed.includes(file.id)) await deleteFile(trip, file.id);
      }
      await rpc('set_booking_travelers', { p_booking: saved.id, p_members: travelers });
    }
    // Only the caller's own code, and only when the caller is on the booking after this save.
    const resulting = travelers ?? travelersOf(trip, existing ?? {});
    for (const [memberId, code] of Object.entries(writableCodes(codes, resulting, myId))) {
      if (cleanCode(code) !== (existing?.codes?.[memberId] ?? '')) await writeCode(trip, saved.id, memberId, code);
    }
    for (const file of added) await uploadFile(trip, { id: saved.id }, file, { memberId: fileMember });
    for (const fileId of replacedFiles(existing?.files, fileMember, added.length, removed)) await deleteFile(trip, fileId);
  } finally { await refreshed(trip); }
  return saved;
}

const cleanCode = code => (code ?? '').toString().trim().slice(0, 120);
const writeCode = (trip, bookingId, memberId, code) => insertOrUpdate('traveler_code',
  { trip_id: trip.id, booking_id: bookingId, member_id: memberId }, { code: cleanCode(code) });

// Remove me from a booking: my personal file goes, then the server drops me. When I'm the only traveler the whole
// booking goes instead (deleteBooking removes the stored files, which a server-side delete would orphan).
export async function leaveBooking(trip, booking, myId) {
  if (!trip.shared || travelersOf(trip, booking).join() === myId) return deleteBooking(trip, booking);
  try {
    const mine = (booking.files ?? []).find(file => file.memberId === myId);
    if (mine) await deleteFile(trip, mine.id);
    await rpc('leave_booking', { p_booking: booking.id });
  } finally { await refreshed(trip); }
}

// Objects go first: the attachment rows disappear with the booking, and the paths would be lost with them. The server
// lists the files only to a caller who may delete the booking (a journey: anyone on it, or the organizer), so a
// refused delete never costs the files. The list includes other travelers' personal tickets.
export async function deleteBooking(trip, booking) {
  if (!trip.shared) {
    await persist({ ...trip, bookings: trip.bookings.filter(item => item.id !== booking.id) }, { remove: booking.files.map(file => file.id) });
    return;
  }
  await removeBookingFiles(trip, await rpc('booking_file_ids', { p_booking: booking.id }));
  await deleteRow('booking', booking.id);
  await refreshed(trip);
}

// A ticket is proof of a booking: attaching a file to a to-do marks it booked.
export const bookedWithFile = booking => (booking.status === 'booked' ? booking : { ...booking, status: 'booked' });

// Attach from the booking or ticket screen. On shared trips the files upload first; only a to-do's status changes on
// the booking row, retried once against the current version if someone edited the booking meanwhile.
export async function attachFiles(trip, booking, added, { memberId } = {}) {
  if (!trip.shared) return saveBooking(trip, booking, bookedWithFile(booking), { added });
  try {
    for (const file of added) await uploadFile(trip, booking, file, { memberId });
    if (added.length && booking.status !== 'booked') {
      try { await updateVersioned('booking', booking.id, booking.version, { status: 'booked' }, 'id, version, status'); }
      catch (error) {
        if (error.code === 'editConflict' && error.current?.status !== 'booked') {
          await updateVersioned('booking', booking.id, error.current.version, { status: 'booked' }, 'id, version, status');
        } else if (error.code !== 'editConflict') throw error;
      }
    }
  } finally { await refreshed(trip); }
}

// The shared ledger (§6.6). Every write is one RPC; the screen refreshes from the next snapshot.
// values: { description, category, currency, amount, payerId, split, shares: [{ memberId, share }] }. Null means someone
// saved this expense first (editConflict).
export async function saveExpense(trip, expense, values) {
  const version = await rpc('save_expense', { p_trip: trip.id, p_expense: expense?.id ?? values.id, p_version: expense?.version ?? null,
    p_description: values.description.trim(), p_currency: values.currency, p_amount: values.amount, p_payer: values.payerId,
    p_split: values.split, p_shares: values.shares.map(share => ({ member: share.memberId, share: share.share })), p_category: values.category });
  await refreshed(trip);
  if (version === null) throw new ApiError('editConflict');
  return version;
}

export async function deleteExpense(trip, expense) {
  await rpc('delete_expense', { p_expense: expense.id });
  await refreshed(trip);
}

// `request` is created when the confirm dialog opens, so a retry of the same confirmation records once. The
// revision is the one the suggestion was computed from; if the ledger changed since, the server refuses.
export async function recordSettlement(trip, transfer, request) {
  try {
    return await rpc('record_settlement', { p_trip: trip.id, p_request: request, p_revision: trip.revision, p_from: transfer.fromId,
      p_to: transfer.toId, p_currency: transfer.currency, p_amount: transfer.amount });
  } finally { await refreshed(trip); }
}

export async function reverseSettlement(trip, payment, request) {
  try { return await rpc('reverse_settlement', { p_settlement: payment.id, p_request: request }); }
  finally { await refreshed(trip); }
}
