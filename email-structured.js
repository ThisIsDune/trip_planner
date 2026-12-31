import { jsonLd, microdata } from './email-html.js';

const text = value => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const first = value => [value].flat()[0];
const name = value => text(first(value)?.name ?? first(value));

// The local date and time of an ISO stamp, ignoring any offset: '2026-12-06T08:25:00+00:00' gives { date: '2026-12-06', time: '08:25' }.
function stamp(value) {
  const match = text(first(value)).match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/);
  return { date: match?.[1] ?? '', time: match?.[2] ?? '' };
}

// A one-line address: { streetAddress: '1 Main St', addressLocality: 'Oslo' } gives '1 Main St, Oslo'.
function address(value) {
  const place = first(value);
  if (!place) return '';
  if (typeof place === 'string') return text(place);
  return ['streetAddress', 'addressLocality', 'postalCode', 'addressCountry'].map(key => text(first(place[key]))).filter(Boolean).join(', ');
}

// Only the fields that have a value: { a: 'x', b: '' } gives { a: 'x' }.
const present = draft => Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined && value !== ''));

function journey(item, trip, kind, from, to, number, provider) {
  const start = stamp(trip.departureTime);
  const end = stamp(trip.arrivalTime);
  return present({
    provider, reference: text(first(item.reservationNumber)), kind, category: 'transport', number, from, to,
    date: start.date, startTime: start.time, endDate: end.date, endTime: end.time,
  });
}

function draftOf(item) {
  const trip = first(item.reservationFor) ?? {};
  switch (item['@type']) {
    case 'FlightReservation': {
      const airline = first(trip.airline) ?? {};
      const number = [text(first(airline.iataCode)), text(first(trip.flightNumber))].filter(Boolean).join(' ');
      const draft = journey(item, trip, 'flight', text(first(first(trip.departureAirport)?.iataCode)), text(first(first(trip.arrivalAirport)?.iataCode)), number, text(first(airline.name)));
      // A flight keeps an empty "to" when the markup gives no arrival code, so the importer knows the field is missing.
      return { ...draft, to: draft.to ?? '' };
    }
    case 'BusReservation':
      return journey(item, trip, 'bus', name(trip.departureBusStop), name(trip.arrivalBusStop), text(first(trip.busNumber)), name(trip.busCompany));
    case 'TrainReservation':
      return journey(item, trip, 'train', name(trip.departureStation), name(trip.arrivalStation), text(first(trip.trainNumber)), name(trip.provider));
    case 'LodgingReservation': {
      const title = text(first(trip.name));
      const start = stamp(item.checkinTime ?? item.checkinDate);
      const end = stamp(item.checkoutTime ?? item.checkoutDate);
      return present({
        category: 'stay', title, provider: title, reference: text(first(item.reservationNumber)),
        date: start.date, startTime: start.time, endDate: end.date, endTime: end.time, address: address(trip.address),
      });
    }
    case 'RentalCarReservation': {
      const start = stamp(item.pickupTime);
      const end = stamp(item.dropoffTime);
      return present({
        provider: name(trip.rentalCompany) || name(item.provider), reference: text(first(item.reservationNumber)), kind: 'car_rental', category: 'transport',
        from: name(item.pickupLocation), to: name(item.dropoffLocation), date: start.date, startTime: start.time, endDate: end.date, endTime: end.time,
      });
    }
    default:
      return null;
  }
}

// One draft per distinct journey or stay in the email's schema.org markup: two passengers on the same flight give one draft.
export function structuredDrafts(html) {
  const seen = new Set();
  const drafts = [];
  for (const item of [...jsonLd(html), ...microdata(html)]) {
    const draft = item && typeof item === 'object' ? draftOf(item) : null;
    if (!draft) continue;
    const key = [draft.reference, draft.number, draft.title, draft.date, draft.startTime].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    drafts.push(draft);
  }
  return drafts;
}
