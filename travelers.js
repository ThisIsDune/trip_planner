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
  trip.shared ? (trip.members ?? []).find(member => member.state === 'active' && member.userId === userId)?.id ?? '' : '';

// 'BA 2584 VCE' or 'FR 9512 Milano Centrale'; blank without a number.
export function journeyTitle({ number, to }) {
  const n = (number ?? '').trim();
  return n ? `${n} ${(to ?? '').trim()}`.trim() : '';
}
