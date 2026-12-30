import assert from 'node:assert/strict';
import { test } from 'node:test';
import { href, legacyHashTarget, parse } from '../router.js';
import { addDays, arrangeTrips, tripStatus } from '../countdown.js';
import { dayContext, leadCard, moveFlexibleStop, orderStops, tripDays } from '../itinerary.js';

test('parses workspace routes, sheets, queries and unknown paths', () => {
  assert.deepEqual(parse('/'), { name: 'trips', sheet: '', params: {}, query: {} });
  assert.equal(parse('/new/import').sheet, 'import');
  assert.deepEqual(parse('/trips/a%2Fb/people').params, { tripId: 'a/b' });
  assert.equal(parse('/trips/t1/people').name, 'trips');
  const day = parse('/trips/t1/itinerary?date=2027-05-11');
  assert.equal(day.name, 'itinerary');
  assert.equal(day.query.date, '2027-05-11');
  assert.deepEqual(parse('/trips/t1/files/f9').params, { tripId: 't1', fileId: 'f9' });
  assert.equal(parse('/trips/t1').name, 'itinerary');
  assert.equal(parse('/trips/t1/nope').name, 'missing');
  assert.equal(parse('/trips/%E0%A4%A/itinerary').name, 'missing');
});

test('builds links that round-trip through the parser', () => {
  const link = href('ideas', { tripId: 'trip 1' }, { city: 'Venice', day: '' });
  assert.equal(link, '/trips/trip%201/ideas?city=Venice');
  assert.deepEqual(parse(link).params, { tripId: 'trip 1' });
  assert.equal(href('ticket', { tripId: 't', fileId: 'f' }), '/trips/t/files/f');
  assert.equal(href('balances', { tripId: 't' }), '/trips/t/balances');
  assert.equal(href('expense', { tripId: 't' }), '/trips/t/expenses/new');
  assert.deepEqual([parse('/trips/t/expenses/e1').name, parse('/trips/t/expenses/e1').sheet, parse('/trips/t/expenses/e1').params.expenseId], ['expenses', 'expense', 'e1']);
  assert.equal(parse('/trips/t/expenses/new').params.expenseId, undefined);
  assert.equal(parse('/trips/t/settle').name, 'settle');
  assert.throws(() => href('budget', { tripId: 't' }), RangeError);
});

test('redirects links from the hash-based app', () => {
  assert.equal(legacyHashTarget('#trip/abc/budget'), '/trips/abc/expenses');
  assert.equal(legacyHashTarget('#trip/abc/bookings'), '/trips/abc/bookings');
  assert.equal(legacyHashTarget('#trip/abc'), '/trips/abc/itinerary');
  assert.equal(legacyHashTarget('#'), null);
});

test('derives countdown labels from calendar dates', () => {
  const trip = { start: '2027-05-10', end: '2027-05-14' };
  assert.deepEqual(tripStatus(trip, '2026-12-29'), { kind: 'days', days: 132 });
  assert.deepEqual(tripStatus(trip, '2027-05-09'), { kind: 'tomorrow' });
  assert.deepEqual(tripStatus(trip, '2027-05-10'), { kind: 'today' });
  assert.deepEqual(tripStatus(trip, '2027-05-14'), { kind: 'inProgress' });
  assert.deepEqual(tripStatus(trip, '2027-05-15'), { kind: 'completed' });
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('features the active trip, then the next upcoming one, never a completed one', () => {
  const trips = [
    { id: 'kyoto', start: '2027-11-07', end: '2027-11-13' },
    { id: 'old', start: '2026-01-01', end: '2026-01-05' },
    { id: 'lisbon', start: '2027-06-19', end: '2027-06-21' },
    { id: 'older', start: '2025-01-01', end: '2025-01-05' },
    { id: 'milan', start: '2027-05-10', end: '2027-05-14' }
  ];
  const upcoming = arrangeTrips(trips, '2026-12-29');
  assert.equal(upcoming.featured.id, 'milan');
  assert.deepEqual(upcoming.others.map(trip => trip.id), ['lisbon', 'kyoto', 'old', 'older']);
  assert.equal(arrangeTrips(trips, '2027-06-20').featured.id, 'lisbon');
  assert.equal(arrangeTrips(trips.filter(trip => trip.id.startsWith('old')), '2026-12-29').featured, null);
});

const file = (name, type) => ({ id: name, name, type });
const sample = {
  id: 'mv', title: 'Milan & Venice', destination: 'Italy', start: '2027-05-10', end: '2027-05-14',
  stops: [
    { id: 'aurora', title: 'Café Aurora', date: '2027-05-10', time: '', city: 'Milan' },
    { id: 'navigli', title: 'Navigli canals', date: '2027-05-10', time: '18:00', city: 'Milan' },
    { id: 'duomo', title: 'Milan Cathedral', date: '2027-05-10', time: '09:00', city: 'Milan' },
    { id: 'brera', title: 'Brera district', date: '2027-05-11', time: '', city: 'Milan' },
    { id: 'sforza', title: 'Sforza Castle', date: '2027-05-11', time: '', city: 'Milan' },
    { id: 'train', title: 'Train to Venice', date: '2027-05-12', time: '14:10', city: 'Milan' },
    { id: 'checkin', title: 'Hotel check-in', date: '2027-05-12', time: '17:00', city: 'Venice' },
    { id: 'checkout', title: 'Hotel check-out', date: '2027-05-14', time: '11:00', city: 'Venice' },
    { id: 'flight', title: 'Flight home', date: '2027-05-14', time: '16:00', city: 'Venice' },
    { id: 'rialto', title: 'Rialto Market', date: '', city: 'Venice' },
    { id: 'cafe', title: 'Find a café', date: '', city: 'Venice' }
  ],
  bookings: [
    { id: 'b1', title: 'Milan Cathedral', category: 'attraction', stopId: 'duomo', files: [file('duomo.pdf', 'application/pdf')] },
    { id: 'b2', title: 'Train to Venice', category: 'transport', stopId: 'train', files: [file('train.png', 'image/png')] },
    { id: 'b3', title: 'Casa Laguna', category: 'stay', stopId: 'checkout', files: [] }
  ]
};

test('orders timed stops by time before flexible stops', () => {
  const day = orderStops(sample.stops.filter(stop => stop.date === '2027-05-10'));
  assert.deepEqual(day.map(stop => stop.id), ['duomo', 'navigli', 'aurora']);
  assert.equal(tripDays(sample).length, 5);
});

test('describes each day type in the design with one main action', () => {
  const lead = date => leadCard(sample, date);
  assert.deepEqual([lead('2027-05-10').type, lead('2027-05-10').action, lead('2027-05-10').stop.id], ['timed', 'ticket', 'duomo']);
  assert.deepEqual([lead('2027-05-11').type, lead('2027-05-11').action, lead('2027-05-11').count], ['flexible', 'map', 2]);
  assert.deepEqual([lead('2027-05-12').type, lead('2027-05-12').action], ['transfer', 'ticket']);
  assert.deepEqual(lead('2027-05-12').context, { from: 'Milan', to: 'Venice', city: 'Venice' });
  const open = lead('2027-05-13');
  assert.deepEqual([open.type, open.action, open.context.city, open.ideas.length], ['open', 'ideas', 'Venice', 2]);
  const departure = lead('2027-05-14');
  assert.deepEqual([departure.type, departure.action, departure.booking.id, departure.next.id], ['departure', 'booking', 'b3', 'flight']);
  const empty = leadCard({ ...sample, stops: [] }, '2027-05-10');
  assert.deepEqual([empty.type, empty.action, empty.context.city, empty.dayIndex], ['empty', 'add', 'Italy', 1]);
});

test('leads with the next upcoming timed stop when viewing today', () => {
  assert.equal(leadCard(sample, '2027-05-10', { today: '2027-05-10', now: '12:00' }).stop.id, 'navigli');
  assert.equal(dayContext(sample, '2027-05-13').city, 'Venice');
});

test('reorders only flexible stops', () => {
  const trip = { ...sample, stops: [...sample.stops] };
  assert.equal(moveFlexibleStop(trip, 'duomo', 1), null);
  const moved = moveFlexibleStop(trip, 'sforza', -1);
  assert.deepEqual(orderStops(moved.filter(stop => stop.date === '2027-05-11')).map(stop => stop.id), ['sforza', 'brera']);
  assert.equal(moveFlexibleStop(trip, 'brera', -1), null);
});
