import { insertRow, myBookingReminders, updateVersioned } from './api.js';

const prefix = 'trip-manager:reminder:';
const key = (tripId, bookingId) => `${prefix}${tripId}:${bookingId}`;

function readLocal(tripId, bookingId) {
  const value = localStorage.getItem(key(tripId, bookingId));
  return value ? JSON.parse(value) : null;
}

export async function remindersForAccount(signedIn) {
  const local = Object.keys(localStorage).filter(name => name.startsWith(prefix)).map(name => JSON.parse(localStorage.getItem(name)));
  return signedIn ? [...local, ...await myBookingReminders().then(rows => rows.map(row => ({ ...row, shared: true })))] : local;
}

export async function readReminder(trip, booking) {
  if (!trip.shared) return readLocal(trip.id, booking.id);
  const rows = await myBookingReminders();
  return rows.find(row => row.booking_key === booking.id && row.trip_id === trip.id) ?? null;
}

export async function saveReminder(shared, record, previous) {
  const { id, trip_id, booking_id, booking_key, calendar_subject, event_id, event_at, source_opening_at, offsets,
    state, event_link, event_confirmed, last_error } = record;
  const values = { calendar_subject, event_id, event_at, source_opening_at, offsets, state, event_link, event_confirmed, last_error };
  if (shared) {
    if (previous) return updateVersioned('booking_reminder', id, previous.version, values, '*');
    return insertRow('booking_reminder', { id, trip_id, booking_id, booking_key, ...values }, '*');
  }

  const current = readLocal(trip_id, booking_key);
  if (current?.version !== previous?.version) throw new Error('editConflict');
  const saved = { id, trip_id, booking_id, booking_key, ...values, version: (previous?.version ?? 0) + 1 };
  localStorage.setItem(key(trip_id, booking_key), JSON.stringify(saved));
  return saved;
}
