// Pure rules for which booking moments show in a day's band (itinerary band design, "The band").
import { isBandBooking, isJourney, isOnBooking, travelersOf } from './travelers.js';

const START_MOMENT = booking => isJourney(booking) ? 'depart' : booking.kind === 'car_rental' ? 'pickup' : 'checkin';
const END_MOMENT = booking => isJourney(booking) ? 'arrive' : booking.kind === 'car_rental' ? 'return' : 'checkout';
const counts = booking => isBandBooking(booking) && (booking.status === 'booked' || booking.status === 'todo') && Boolean(booking.bookingStart);

// True when the booking has a band moment on this date (its start day, or its end day).
export const onBandDay = (booking, date) => counts(booking) && (booking.bookingStart === date || (Boolean(booking.bookingEnd) && booking.bookingEnd === date));

// The day's band items: timed ones by time (booking order breaks ties), then untimed ones in booking order.
export function bandItems(trip, date, myId) {
  const items = [];
  for (const booking of trip.bookings ?? []) {
    if (!counts(booking)) continue;
    const journey = isJourney(booking);
    const who = journey ? travelersOf(trip, booking) : [];
    const mine = journey && Boolean(myId) && isOnBooking(trip, booking, myId) && who.includes(myId);
    if (booking.bookingStart === date) items.push({ booking, moment: START_MOMENT(booking), time: booking.bookingStartTime ?? '', who, mine });
    if (booking.bookingEnd && booking.bookingEnd === date) items.push({ booking, moment: END_MOMENT(booking), time: booking.bookingEndTime ?? '', who, mine });
  }
  const indexed = items.map((item, index) => ({ item, index }));
  const timed = indexed.filter(({ item }) => item.time).sort((a, b) => a.item.time.localeCompare(b.item.time) || a.index - b.index);
  const untimed = indexed.filter(({ item }) => !item.time);
  return [...timed, ...untimed].map(({ item }) => item);
}

const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// Gap to the next journey of the same kind of moment (arrive after arrive, depart after depart), when both are timed.
export function waitNote(items, index) {
  const a = items[index];
  const b = items[index + 1];
  if (!a || !b || !isJourney(a.booking) || !isJourney(b.booking) || a.moment !== b.moment) return null;
  if (a.moment !== 'arrive' && a.moment !== 'depart') return null;
  if (!a.time || !b.time) return null;
  return { minutes: minutesOf(b.time) - minutesOf(a.time), otherWho: b.who };
}
