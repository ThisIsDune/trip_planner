// Pure rules for which booking moments show in a day's band (itinerary band design, "The band").
import { isBandBooking, isJourney, isOnBooking, travelersOf } from './travelers.js';

const START_MOMENT = booking => isJourney(booking) ? 'depart' : booking.kind === 'car_rental' ? 'pickup' : 'checkin';
const END_MOMENT = booking => isJourney(booking) ? 'arrive' : booking.kind === 'car_rental' ? 'return' : 'checkout';
const counts = booking => isBandBooking(booking) && (booking.status === 'booked' || booking.status === 'todo') && Boolean(booking.bookingStart);

// The booking's end date. A journey saved with an end time but no end date lands or arrives on its start day.
export const endOf = booking => booking.bookingEnd || (isJourney(booking) && booking.bookingEndTime ? booking.bookingStart ?? '' : '');

// True when the booking has a band moment on this date (its start day, or its end day).
export const onBandDay = (booking, date) => counts(booking) && (booking.bookingStart === date || (Boolean(endOf(booking)) && endOf(booking) === date));

// The day's band items: timed ones by time (booking order breaks ties), then untimed ones in booking order.
export function bandItems(trip, date, myId) {
  const items = [];
  for (const booking of trip.bookings ?? []) {
    if (!counts(booking)) continue;
    const journey = isJourney(booking);
    const who = journey ? travelersOf(trip, booking) : [];
    const mine = journey && Boolean(myId) && isOnBooking(trip, booking, myId) && who.includes(myId);
    if (booking.bookingStart === date) items.push({ booking, moment: START_MOMENT(booking), time: booking.bookingStartTime ?? '', who, mine });
    if (endOf(booking) && endOf(booking) === date) items.push({ booking, moment: END_MOMENT(booking), time: booking.bookingEndTime ?? '', who, mine });
  }
  const indexed = items.map((item, index) => ({ item, index }));
  const timed = indexed.filter(({ item }) => item.time).sort((a, b) => a.item.time.localeCompare(b.item.time) || a.index - b.index);
  const untimed = indexed.filter(({ item }) => !item.time);
  return [...timed, ...untimed].map(({ item }) => item);
}

const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// Gap to the next journey on the day, when both are timed and head the same way (arrive then arrive, depart then depart).
// Stays and cars between them are skipped, so a pick-up never hides the wait for the next arrival.
export function waitNote(items, index) {
  const a = items[index];
  if (!a || !isJourney(a.booking) || (a.moment !== 'arrive' && a.moment !== 'depart')) return null;
  const b = items.slice(index + 1).find(item => isJourney(item.booking));
  if (!b || b.moment !== a.moment || !a.time || !b.time) return null;
  return { minutes: minutesOf(b.time) - minutesOf(a.time), otherWho: b.who, moment: a.moment, kind: b.booking.kind };
}

// Which wait-note string fits, and whose names fill it: "until you land", "until Leo lands", "until you and Leo
// land", "before your train", "before Leo's flight", "before your flight with Leo". No travelers (a device trip) is you.
export function waitWording({ moment, kind, otherWho }, myId) {
  const others = otherWho.filter(id => id !== myId);
  const withMe = !otherWho.length || (Boolean(myId) && otherWho.includes(myId));
  if (moment === 'depart') {
    return { key: !others.length ? 'waitBeforeYours' : withMe ? 'waitBeforeYoursWith' : 'waitBefore', names: others };
  }
  const verb = kind === 'flight' ? 'Land' : 'Arrive';
  if (!others.length) return { key: 'waitUntilYou' + verb, names: [] };
  if (!withMe && others.length === 1) return { key: 'waitUntil' + verb + 's', names: others };
  return { key: 'waitUntil' + verb + 'Many', names: withMe ? [myId, ...others] : others };
}
