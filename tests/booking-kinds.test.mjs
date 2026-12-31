import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { BOOKING_KINDS, bookingIcon, columnsFor, detailLine, filterBookings, kindOf, placeOn, placeText, tileOf, townOf } from '../booking-kinds.js';
import { bookingCategories } from '../trip-draft.js';
import { labels } from '../strings.js';

test('the booking categories match the database check', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20270105120000_booking_kinds.sql', import.meta.url), 'utf8');
  const check = sql.match(/constraint booking_category check \(category in \(([^)]*)\)\)/)[1];
  assert.deepEqual(check.split(',').map(item => item.trim().replace(/'/g, '')), bookingCategories);
});

test('kindOf reads the form kind from category and kind', () => {
  assert.equal(kindOf({ category: 'transport', kind: 'flight' }), 'flight');
  assert.equal(kindOf({ category: 'transport', kind: 'train' }), 'rail');
  assert.equal(kindOf({ category: 'transport', kind: 'ferry' }), 'rail');
  assert.equal(kindOf({ category: 'transport', kind: 'car_rental' }), 'car');
  assert.equal(kindOf({ category: 'stay', kind: '' }), 'stay');
  assert.equal(kindOf({ category: 'attraction' }), 'ticket');
  assert.equal(kindOf({ category: 'restaurant' }), 'restaurant');
  assert.equal(kindOf({ category: 'other' }), 'other');
  // A bus or taxi saved before kinds existed.
  assert.equal(kindOf({ category: 'transport', kind: '' }), 'other');
  assert.equal(kindOf(undefined), 'other');
});

test('columnsFor round-trips every form kind', () => {
  for (const kind of BOOKING_KINDS) assert.equal(kindOf(columnsFor(kind)), kind);
  assert.deepEqual(columnsFor('rail', 'ferry'), { category: 'transport', kind: 'ferry' });
  assert.deepEqual(columnsFor('rail'), { category: 'transport', kind: 'train' });
  assert.deepEqual(columnsFor('restaurant'), { category: 'restaurant', kind: '' });
});

test('tileOf keeps the train or ferry glyph and a colour per kind', () => {
  assert.deepEqual(tileOf({ category: 'transport', kind: 'ferry' }), { icon: 'ferry', tone: 'transport' });
  assert.deepEqual(tileOf({ category: 'transport', kind: 'train' }), { icon: 'train', tone: 'transport' });
  assert.deepEqual(tileOf({ category: 'stay' }), { icon: 'stay', tone: 'stay' });
  assert.deepEqual(tileOf({ category: 'attraction' }), { icon: 'ticket', tone: 'sightseeing' });
  assert.deepEqual(tileOf({ category: 'restaurant' }), { icon: 'restaurant', tone: 'food' });
  assert.deepEqual(tileOf({ category: 'other' }), { icon: 'other', tone: 'other' });
});

test('every kind has an icon and names in both languages', () => {
  for (const kind of [...BOOKING_KINDS, 'train', 'ferry', 'email']) assert.match(bookingIcon(kind), /^<svg /);
  for (const kind of BOOKING_KINDS) {
    for (const key of ['kindTile_' + kind, 'newKind_' + kind]) {
      assert.ok(labels[key]?.[0] && labels[key]?.[1], key);
    }
  }
});

test('townOf takes the town from an address', () => {
  assert.equal(townOf('Zatzerhofweg 4, 39040 Varna'), 'Varna');
  assert.equal(townOf('Via Portici Minori 4, 39042 Bressanone, Italy'), 'Bressanone');
  assert.equal(townOf('10 Downing St, London SW1A 2AA'), 'London');
  assert.equal(townOf('Ortisei'), 'Ortisei');
  assert.equal(townOf('Rue de Rivoli, Paris'), 'Paris');
  assert.equal(townOf(''), '');
});

test('placeOn links a stop on that day by name, otherwise keeps the text as an address', () => {
  const trip = { start: '2027-01-23', end: '2027-01-29', stops: [
    { id: 's1', date: '2027-01-25', title: 'Seceda' }, { id: 's2', date: '2027-01-26', title: 'Seceda' }] };
  assert.deepEqual(placeOn(trip, '2027-01-25', ' seceda '), { stopId: 's1', date: '', address: '' });
  assert.deepEqual(placeOn(trip, '2027-01-24', 'Seceda'), { stopId: '', date: '2027-01-24', address: 'Seceda' });
  assert.deepEqual(placeOn(trip, '2027-01-24', ''), { stopId: '', date: '2027-01-24', address: '' });
  // Outside the trip it keeps its reservation date only; the itinerary has no such day.
  assert.deepEqual(placeOn(trip, '2027-02-02', 'Fink'), { stopId: '', date: '', address: 'Fink' });
});

test('placeText shows the linked stop, else the address', () => {
  const trip = { stops: [{ id: 's1', title: 'Seceda' }] };
  assert.equal(placeText(trip, { stopId: 's1', address: 'x' }), 'Seceda');
  assert.equal(placeText(trip, { stopId: '', address: 'Via Fink 4', city: 'Bressanone' }), 'Via Fink 4');
  assert.equal(placeText(trip, { stopId: 'gone', address: '' }), '');
});

const fmt = {
  day: value => ({ '2027-01-23': 'Sat, Jan 23', '2027-01-25': 'Mon, Jan 25', '2027-01-27': 'Wed, Jan 27' })[value] ?? value,
  short: value => 'Jan ' + Number(value.slice(8)),
  time: value => ({ '09:05': '9:05am', '12:20': '12:20pm', '10:00': '10am', '08:12': '8:12am', '08:41': '8:41am' })[value] ?? value,
  nights: n => `${n} nights`
};

test('detailLine: journeys show both ends and the day', () => {
  const flight = { category: 'transport', kind: 'flight', from: 'LHR', to: 'VCE', bookingStart: '2027-01-23', bookingStartTime: '09:05', bookingEndTime: '12:20' };
  assert.equal(detailLine({ stops: [] }, flight, fmt), 'LHR 9:05am → VCE 12:20pm · Sat, Jan 23');
  const train = { category: 'transport', kind: 'train', from: 'Bressanone', to: 'Bolzano', bookingStart: '2027-01-27', bookingStartTime: '08:12', bookingEndTime: '08:41' };
  assert.equal(detailLine({ stops: [] }, train, fmt), 'Bressanone 8:12am → Bolzano 8:41am · Wed, Jan 27');
  assert.equal(detailLine({ stops: [] }, { category: 'transport', kind: 'ferry', bookingStart: '2027-01-23' }, fmt), 'Sat, Jan 23');
});

test('detailLine: cars, stays and one-day bookings', () => {
  const car = { category: 'transport', kind: 'car_rental', provider: 'Budget', from: 'VCE airport', bookingStart: '2027-01-23', bookingEnd: '2027-01-29' };
  assert.equal(detailLine({ stops: [] }, car, fmt), 'Budget · VCE airport · Jan 23 – Jan 29');
  const stay = { category: 'stay', city: 'Varna', address: 'Zatzerhofweg 4, 39040 Varna', bookingStart: '2027-01-23', bookingEnd: '2027-01-29' };
  assert.equal(detailLine({ stops: [] }, stay, fmt), 'Varna · 6 nights · Jan 23 – Jan 29');
  const ticket = { category: 'attraction', stopId: 's1', bookingStart: '2027-01-25', bookingStartTime: '10:00' };
  assert.equal(detailLine({ stops: [{ id: 's1', title: 'Seceda' }] }, ticket, fmt), 'Seceda · 10am · Mon, Jan 25');
  const pass = { category: 'attraction', bookingStart: '2027-01-24', bookingEnd: '2027-01-28' };
  assert.equal(detailLine({ stops: [] }, pass, fmt), 'Jan 24 – Jan 28');
  // A booking from before reservation dates were asked for still shows its itinerary day.
  assert.equal(detailLine({ stops: [] }, { category: 'attraction', date: '2027-01-25' }, fmt), 'Mon, Jan 25');
  assert.equal(detailLine({ stops: [] }, { category: 'other' }, fmt), '');
});

test('filterBookings: all, to book, booked', () => {
  const list = [{ id: 1, status: 'todo' }, { id: 2, status: 'booked' }, { id: 3, status: 'booked' }];
  assert.deepEqual(filterBookings(list, 'all').map(item => item.id), [1, 2, 3]);
  assert.deepEqual(filterBookings(list, 'todo').map(item => item.id), [1]);
  assert.deepEqual(filterBookings(list, 'booked').map(item => item.id), [2, 3]);
});

test('a bus is a rail-kind journey with its own icon', () => {
  assert.deepEqual(columnsFor('rail', 'bus'), { category: 'transport', kind: 'bus' });
  assert.equal(kindOf({ kind: 'bus' }), 'rail');
  assert.deepEqual(tileOf({ kind: 'bus', category: 'transport' }), { icon: 'bus', tone: 'transport' });
  assert.notEqual(bookingIcon('bus'), bookingIcon('train'));
});
