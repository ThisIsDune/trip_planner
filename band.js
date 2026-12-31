// Pure rules for which booking moments show in a day's band (itinerary band design, "The band").
import { isBandBooking, isJourney, isOnBooking, travelersOf } from './travelers.js';
import { AIRPORT_ZONES, airportIn } from './airports.js';
import { utcMs } from './times.js';

const START_MOMENT = booking => isJourney(booking) ? 'depart' : booking.kind === 'car_rental' ? 'pickup' : 'checkin';
const END_MOMENT = booking => isJourney(booking) ? 'arrive' : booking.kind === 'car_rental' ? 'return' : 'checkout';
const counts = booking => isBandBooking(booking) && (booking.status === 'booked' || booking.status === 'todo') && Boolean(booking.bookingStart);

// The booking's end date. A journey saved with an end time but no end date lands or arrives on its start day.
export const endOf = booking => booking.bookingEnd || (isJourney(booking) && booking.bookingEndTime ? booking.bookingStart ?? '' : '');

// True when the booking has a band moment on this date (its start day, or its end day).
export const onBandDay = (booking, date) => counts(booking) && (booking.bookingStart === date || (Boolean(endOf(booking)) && endOf(booking) === date));

// The time zone an item's clock time is in, when the item says: a flight's airport, or a car rental's pick-up or
// return place when it names an airport ("BGY Airport", "Orio Al Serio International Airport"). Null otherwise.
function ownZone({ booking, moment }) {
  if (booking.kind === 'flight') return AIRPORT_ZONES[moment === 'depart' ? booking.from : booking.to] ?? null;
  if (booking.kind === 'car_rental') {
    const place = (moment === 'pickup' ? booking.from : booking.to) ?? '';
    const code = place.match(/\b[A-Z]{3}\b/g)?.find(word => AIRPORT_ZONES[word]) || airportIn(place);
    return code ? AIRPORT_ZONES[code] : null;
  }
  return null;
}

// Where the traveler is through the day, from its zoned flights: in the first departure's zone until it leaves, in
// the air until it lands, then in the arrival's zone. Each stretch is { zone, from, to } in UTC milliseconds.
function stretches(anchors) {
  const list = [];
  let start = -Infinity;
  let zone = anchors[0]?.zone ?? null;
  for (const anchor of anchors) {
    if (anchor.moment === 'depart') {
      if (start !== null) list.push({ zone: anchor.zone, from: start, to: anchor.at });
      start = null;
    } else {
      if (start === -Infinity) list.push({ zone: anchor.zone, from: -Infinity, to: anchor.at });
      start = anchor.at;
      zone = anchor.zone;
    }
  }
  if (start !== null && zone) list.push({ zone, from: start, to: Infinity });
  return list;
}

// Each timed item's moment in UTC, so the band reads in real order across time zones. An item with no zone of its
// own takes the zone of where the traveler is at that clock time. When the time fits two places (a big westward
// flight), a check-out or car return goes before the flight and anything else after landing. With no zoned
// flights on the day, every time is read in one zone, which keeps clock order.
function placeInTime(timed, date) {
  for (const item of timed) {
    const zone = ownZone(item);
    item.at = zone ? utcMs(zone, date, item.time) : null;
  }
  const anchors = timed.filter(item => item.at !== null && item.booking.kind === 'flight')
    .map(item => ({ moment: item.moment, zone: ownZone(item), at: item.at })).sort((a, b) => a.at - b.at);
  const list = stretches(anchors);
  for (const item of timed) {
    if (item.at !== null) continue;
    if (!list.length) { item.at = utcMs('UTC', date, item.time); continue; }
    const options = list.map(stretch => {
      const at = utcMs(stretch.zone, date, item.time);
      return { at, miss: at < stretch.from ? stretch.from - at : at > stretch.to ? at - stretch.to : 0 };
    });
    const fits = options.filter(option => !option.miss);
    const before = item.moment === 'checkout' || item.moment === 'return';
    item.at = fits.length ? (before ? fits[0] : fits.at(-1)).at : options.reduce((a, b) => (b.miss < a.miss ? b : a)).at;
  }
}

// The day's band items: timed ones in real time order (booking order breaks ties), then untimed ones in booking order.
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
  placeInTime(items.filter(item => item.time), date);
  const indexed = items.map((item, index) => ({ item, index }));
  const timed = indexed.filter(({ item }) => item.time).sort((a, b) => a.item.at - b.item.at || a.index - b.index);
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
  const minutes = a.at != null && b.at != null ? Math.round((b.at - a.at) / 60000) : minutesOf(b.time) - minutesOf(a.time);
  return { minutes, otherWho: b.who, moment: a.moment, kind: b.booking.kind };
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
