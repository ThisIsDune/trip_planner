// Pure rules for who is on a booking and what is personal to each traveler (itinerary band design, "Data").
// No browser APIs, so everything here runs in Node tests.
import { canEditContent } from './sharing.js';

export const JOURNEYS = ['flight', 'train', 'ferry'];

export const isJourney = booking => JOURNEYS.includes(booking?.kind);
export const isBandBooking = booking => isJourney(booking) || booking?.kind === 'car_rental' || booking?.category === 'stay';

const activeIds = trip => (trip.members ?? []).filter(member => member.state === 'active').map(member => member.id);

// The booking's travelers; empty rows mean every active member. Device trips have one user and show no faces.
export function travelersOf(trip, booking) {
  if (!trip.shared) return [];
  const active = activeIds(trip);
  const listed = booking.travelers ?? [];
  return listed.length ? listed : active;
}

export function isOnBooking(trip, booking, memberId) {
  if (!trip.shared) return true;
  const active = activeIds(trip);
  if (!active.includes(memberId)) return false;
  const listed = booking.travelers ?? [];
  return !listed.length || listed.includes(memberId);
}

// A shared journey has one code per traveler; everything else has the booking's own reference.
export const codeFor = (trip, booking, memberId) =>
  trip.shared && isJourney(booking) ? booking.codes?.[memberId] ?? '' : booking.reference ?? '';

export const personalFile = (booking, memberId) =>
  (memberId && (booking.files ?? []).find(file => file.memberId === memberId)) || null;

export const canWritePersonal = (trip, booking, myId) => canEditContent(trip, 'bookings') && isOnBooking(trip, booking, myId);

export const myMemberId = (trip, userId) =>
  userId && trip.shared ? (trip.members ?? []).find(member => member.state === 'active' && member.userId === userId)?.id ?? '' : '';

// 'BA 2584 VCE' or 'FR 9512 Milano Centrale'; blank without a number.
export function journeyTitle({ number, to }) {
  const n = (number ?? '').trim();
  return n ? `${n} ${(to ?? '').trim()}`.trim() : '';
}

// The codes a save may write: none unless the caller is among the booking's travelers, then only the travelers' own.
export const writableCodes = (codes, travelers, myId) => !myId || !travelers.includes(myId) ? {}
  : Object.fromEntries(Object.entries(codes ?? {}).filter(([memberId]) => travelers.includes(memberId)));

// My own ticket file: the one tagged with my member id on a shared trip, the booking's own file on a device trip.
export const myFile = (trip, booking, myId) => trip.shared ? personalFile(booking, myId) : (booking.files ?? [])[0] ?? null;

// Which buttons the booking sheet shows to this member (itinerary band design, "Details").
export function sheetButtons(trip, booking, myId) {
  const edit = canEditContent(trip, 'bookings');
  const on = isOnBooking(trip, booking, myId);
  if (!isJourney(booking)) {
    const shared = (booking.files ?? [])[0];
    return { primary: shared ? 'openFile' : null, secondary: edit ? 'delete' : null, edit };
  }
  const primary = !on ? null : myFile(trip, booking, myId) ? 'openPass' : canWritePersonal(trip, booking, myId) ? 'attachPass' : null;
  const secondary = !edit || !on ? null : trip.shared && travelersOf(trip, booking).length > 1 ? 'removeMe' : 'delete';
  return { primary, secondary, edit };
}

// A journey's reference fills the code of each traveler who has none yet; codes already set are never overwritten.
export function bookingCodes(values, travelers, existingCodes = {}) {
  const reference = (values.reference ?? '').trim();
  if (!isJourney(values) || !reference) return {};
  return Object.fromEntries(travelers.filter(memberId => !existingCodes?.[memberId]).map(memberId => [memberId, reference]));
}

// Band bookings sit on their own dates, so a booking pinned to a specific day keeps that day as its start date.
export const bandStart = (values, band = isBandBooking(values)) => values.bookingStart || (band && values.date) || '';
