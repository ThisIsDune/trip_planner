// Booking kinds for the Bookings tab and its forms (design/bookings-tab-decisions.md 4, 6, 8, 9, 12).
// A kind is what the person picked in + Booking; the database keeps it as category plus kind. No browser APIs, so
// everything here runs in Node tests.

// The picker order. From email is the eighth tile, added by the screen, because it isn't a kind.
export const BOOKING_KINDS = ['flight', 'rail', 'car', 'stay', 'ticket', 'restaurant', 'other'];

// Forms with one date, an optional end date and a Place that can be a stop on that day.
export const ONE_DAY_KINDS = ['ticket', 'restaurant', 'other'];

export function kindOf(booking) {
  if (booking?.kind === 'flight') return 'flight';
  if (booking?.kind === 'train' || booking?.kind === 'ferry' || booking?.kind === 'bus') return 'rail';
  if (booking?.kind === 'car_rental') return 'car';
  if (booking?.category === 'stay') return 'stay';
  if (booking?.category === 'attraction') return 'ticket';
  if (booking?.category === 'restaurant') return 'restaurant';
  // Other, and transport saved before kinds existed (a bus or a taxi).
  return 'other';
}

// The category and kind columns for a form kind. Train/ferry/bus takes its kind from the form's switch.
export function columnsFor(kind, rail = 'train') {
  return {
    flight: { category: 'transport', kind: 'flight' },
    rail: { category: 'transport', kind: ['ferry', 'bus'].includes(rail) ? rail : 'train' },
    car: { category: 'transport', kind: 'car_rental' },
    stay: { category: 'stay', kind: '' },
    ticket: { category: 'attraction', kind: '' },
    restaurant: { category: 'restaurant', kind: '' },
    other: { category: 'other', kind: '' }
  }[kind] ?? { category: 'other', kind: '' };
}

// The row tile: its glyph, and a colour shared with the Expenses tiles (style.css .category-tile.<tone>).
const TONES = { flight: 'transport', rail: 'transport', car: 'transport', stay: 'stay', ticket: 'sightseeing', restaurant: 'food', other: 'other' };
export function tileOf(booking) {
  const kind = kindOf(booking);
  return { icon: kind === 'rail' ? (['ferry', 'bus'].includes(booking.kind) ? booking.kind : 'train') : kind, tone: TONES[kind] };
}
export const toneOf = kind => TONES[kind] ?? 'other';

// 24 × 24 line icons, drawn with stroke="currentColor" (design/bookings-tab.html).
const PATHS = {
  flight: '<path d="M12 3a1.5 1.5 0 0 1 1.5 1.5v5l7 4.5v2l-7-2.2v4.2l2 1.5V21L12 20l-3.5 1v-1.5l2-1.5v-4.2l-7 2.2v-2l7-4.5v-5A1.5 1.5 0 0 1 12 3z"/>',
  train: '<rect x="6" y="3" width="12" height="13" rx="3"/><path d="M6 10h12M9 16l-2 4M15 16l2 4M9.5 13h0M14.5 13h0"/>',
  ferry: '<path d="M3 14h18l-2.5 5h-13zM7 14v-4h10v4M12 10V5"/>',
  bus: '<rect x="5" y="3" width="14" height="15" rx="2.5"/><path d="M5 11h14M5 7h14M8 18v2M16 18v2"/><circle cx="8.5" cy="14.5" r="0.8"/><circle cx="15.5" cy="14.5" r="0.8"/>',
  car: '<path d="M4 16v-3.5L6 7h12l2 5.5V16zM4 12.5h16"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/>',
  stay: '<path d="M3 19V6M3 15h18v4M21 15v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11.5" r="1.6"/>',
  ticket: '<path d="M3.5 8a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1v2.2a2 2 0 0 0 0 3.6V16a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-2.2a2 2 0 0 0 0-3.6z"/><path d="M14.5 7.5v9" stroke-dasharray="1.5 2.2"/>',
  restaurant: '<path d="M6 3v6a2 2 0 0 0 4 0V3M8 11v10M17 21V3c-2 1.4-3 4-3 8h3"/>',
  // A calendar with a check: something booked for a day. Three dots read as a More menu.
  other: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M9 15l2 2 4-4"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6l8.5 7 8.5-7"/>'
};
PATHS.rail = PATHS.train;
export const bookingIcon = key => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[key] ?? PATHS.other}</svg>`;

// The town in an address: the part with a postcode, without it; otherwise the last part. "Zatzerhofweg 4, 39040
// Varna" is Varna. A trailing country is skipped when an earlier part carries the postcode.
export function townOf(address) {
  const parts = (address ?? '').split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  const postcode = /\b(?=[A-Z0-9]*\d)[A-Z0-9]{2,5}(?:\s?[A-Z0-9]{3})?\b/;
  const coded = parts.slice(parts.length > 1 ? 1 : 0).find(part => postcode.test(part));
  const pick = coded ?? parts.at(-1);
  return pick.replace(/\b(?=[A-Z0-9]*\d)[A-Z0-9]{2,5}(?:\s?[A-Z0-9]{3})?\b/g, '').replace(/\s+/g, ' ').trim() || pick;
}

// Where a ticket, a table or another one-day booking shows (decision 9): under the stop on that day whose name is its
// Place, otherwise on its own day, keeping Place as an address. A date outside the trip has no day to show on.
export function placeOn(trip, date, place) {
  const text = (place ?? '').trim();
  const name = text.toLowerCase();
  const stop = name && date ? trip.stops.find(item => item.date === date && item.title.trim().toLowerCase() === name) : null;
  if (stop) return { stopId: stop.id, date: '', address: '' };
  const inTrip = Boolean(date) && date >= trip.start && date <= trip.end;
  return { stopId: '', date: inTrip ? date : '', address: text };
}

// What a one-day booking's Place field shows: its stop's name, or its address.
export const placeText = (trip, booking) =>
  (booking.stopId ? trip.stops.find(stop => stop.id === booking.stopId)?.title : booking.address) ?? '';

const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// The row's detail line (decision 1). fmt: { day, short, time, nights } formatters, so this stays testable.
// "LHR 9:05am → VCE 12:20pm · Sat, Jan 23", "Budget · VCE airport · Jan 23 – Jan 29",
// "Varna · 6 nights · Jan 23 – Jan 29", "Seceda · 10am · Mon, Jan 25".
export function detailLine(trip, booking, fmt) {
  const start = booking.bookingStart || booking.date || trip.stops.find(stop => stop.id === booking.stopId)?.date || '';
  const end = booking.bookingEnd && booking.bookingEnd !== start ? booking.bookingEnd : '';
  const when = !start ? '' : end ? `${fmt.short(start)} – ${fmt.short(end)}` : fmt.day(start);
  const time = value => value ? fmt.time(value) : '';
  const join = parts => parts.filter(Boolean).join(' · ');
  const kind = kindOf(booking);
  if (kind === 'flight' || kind === 'rail') {
    const side = (place, clock) => [place, time(clock)].filter(Boolean).join(' ');
    const a = side(booking.from, booking.bookingStartTime);
    const b = side(booking.to, booking.bookingEndTime);
    return join([a || b ? `${a}${a && b ? ' → ' : ''}${b}` : '', start ? fmt.day(start) : '']);
  }
  if (kind === 'car') return join([booking.provider, booking.from, when]);
  if (kind === 'stay') {
    const nights = start && end ? dayCount(start, end) : 0;
    return join([booking.city || townOf(booking.address), nights > 0 ? fmt.nights(nights) : '', when]);
  }
  return join([placeText(trip, booking), end ? '' : time(booking.bookingStartTime), when]);
}

// The list filters (decision 5).
export const FILTERS = ['all', 'todo', 'booked'];
export const filterBookings = (bookings, filter) => bookings.filter(item =>
  filter === 'todo' ? item.status !== 'booked' : filter === 'booked' ? item.status === 'booked' : true);
