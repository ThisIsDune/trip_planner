// Pure rules for who is on a booking and what is personal to each traveler (itinerary band design, "Data").
// No browser APIs, so everything here runs in Node tests.
import { canEditContent } from './sharing.js';

export const JOURNEYS = ['flight', 'train', 'ferry', 'bus'];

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

// The member's newest personal file, so a replaced pass opens the new one.
export const personalFile = (booking, memberId) =>
  (memberId && (booking.files ?? []).findLast(file => file.memberId === memberId)) || null;

// Files every member can open. A shared journey's personal files are each traveler's own, so only untagged files are
// listed with them; a device trip's journey file is its one ticket, shown on the ticket row instead.
export function sharedFiles(trip, booking) {
  const files = booking.files ?? [];
  if (!isJourney(booking)) return files;
  return trip.shared ? files.filter(file => !file.memberId) : [];
}

export const canWritePersonal = (trip, booking, myId) => canEditContent(trip, 'bookings') && isOnBooking(trip, booking, myId);

export const myMemberId = (trip, userId) =>
  userId && trip.shared ? (trip.members ?? []).find(member => member.state === 'active' && member.userId === userId)?.id ?? '' : '';

// 'BA 2584 VCE' or 'FR 9512 Milano Centrale'; blank without a number.
export function journeyTitle({ number, to }) {
  const n = (number ?? '').trim();
  return n ? `${n} ${(to ?? '').trim()}`.trim() : '';
}

// The codes a save may write: each traveler sees and edits only their own code, so at most the caller's, and only
// when the caller is among the booking's travelers.
export const writableCodes = (codes, travelers, myId) =>
  myId && travelers.includes(myId) && Object.hasOwn(codes ?? {}, myId) ? { [myId]: codes[myId] } : {};

// My own ticket file: the one tagged with my member id on a shared trip, the booking's own file on a device trip.
export const myFile = (trip, booking, myId) => trip.shared ? personalFile(booking, myId) : (booking.files ?? [])[0] ?? null;

// Which buttons the booking sheet shows to this member (itinerary band design, "Details"). Files open from their own
// rows on the sheet and are added in Edit (bookings tab, decision 2), so the sheet ends with Edit and Delete only.
// A journey is deleted by anyone on it or by the organizer (decision 2026-12-31); Remove me shows only when others stay
// on it. Other bookings are deleted by any editor. The server's can_delete_booking holds the same rule.
export function sheetButtons(trip, booking, myId) {
  const edit = canEditContent(trip, 'bookings');
  if (!isJourney(booking)) return { edit, removeMe: false, delete: edit };
  const on = isOnBooking(trip, booking, myId);
  const removeMe = edit && on && Boolean(trip.shared) && travelersOf(trip, booking).length > 1;
  return { edit, removeMe, delete: edit && (on || trip.role === 'organizer') };
}

// A shared journey's reference field is the saver's own code. Returns the codes to write, or throws a strings.js key
// when the form holds a code or ticket that only a traveler can keep.
export function journeyCodes(values, travelers, myId, addedFiles = 0) {
  if (!isJourney(values)) return {};
  const reference = (values.reference ?? '').trim();
  const on = Boolean(myId) && travelers.includes(myId);
  if (addedFiles && !on) throw new Error('ticketNeedsTraveler');
  if (reference && !on) throw new Error('codeNeedsTraveler');
  return on ? { [myId]: reference } : {};
}

// A journey's form values made consistent: flight, train and bus numbers upper-cased with single spaces (ferry names
// stay as typed), flight places as IATA codes, and a blank end date read as the start date when there is an end time.
// A car rental keeps its pick-up and return places in from and to (bookings tab, decision 8).
export function normalizeJourney(values) {
  if (values?.kind === 'car_rental') return { ...values, number: '', from: (values.from ?? '').trim(), to: (values.to ?? '').trim() };
  if (!isJourney(values)) return { ...values, number: '', from: '', to: '' };
  const out = { ...values, number: (values.number ?? '').trim(), from: (values.from ?? '').trim(), to: (values.to ?? '').trim() };
  if (out.kind !== 'ferry') out.number = out.number.replace(/\s+/g, ' ').toUpperCase();
  if (out.kind === 'flight') Object.assign(out, { from: out.from.toUpperCase(), to: out.to.toUpperCase() });
  if (!out.bookingEnd && out.bookingEndTime && out.bookingStart) out.bookingEnd = out.bookingStart;
  return out;
}

// An imported confirmation that is already in the trip: the same reference (a shared code, or one of my own journey
// codes), or for journeys the same service number on the same day. `exceptId` is the to-do being completed.
export function duplicateImport(bookings, draft, exceptId = '') {
  const same = (a, b) => Boolean(a) && (a ?? '').toString().trim().toLowerCase() === (b ?? '').toString().trim().toLowerCase();
  const reference = (draft.reference ?? '').trim();
  const number = (draft.number ?? '').replace(/\s+/g, ' ').trim();
  const start = draft.bookingStart || draft.date || '';
  return bookings.some(item => item.id !== exceptId && (
    (reference && [item.reference, ...Object.values(item.codes ?? {})].some(code => same(code, reference)))
    || (isJourney(draft) && number && start && item.kind === draft.kind && item.bookingStart === start
      && same((item.number ?? '').replace(/\s+/g, ' '), number))));
}

// Band bookings sit on their own dates, so a booking pinned to a specific day keeps that day as its start date.
export const bandStart = (values, band = isBandBooking(values)) => values.bookingStart || (band && values.date) || '';

// After new personal files upload, the member's earlier personal files go (a replaced pass), except ones already removed.
export const replacedFiles = (files, memberId, addedCount, removed = []) => !memberId || !addedCount ? []
  : (files ?? []).filter(file => file.memberId === memberId && !removed.includes(file.id)).map(file => file.id);
