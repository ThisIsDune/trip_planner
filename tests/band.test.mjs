import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandItems, waitNote } from '../band.js';
import { dateBookings } from '../itinerary.js';

const members = ['me', 'maya', 'leo'].map(id => ({ id, userId: `u-${id}`, state: 'active' }));
const b = (id, fields) => ({ id, status: 'booked', category: 'transport', travelers: [], bookingStart: '', bookingStartTime: '', bookingEnd: '', bookingEndTime: '', stopId: '', date: '', ...fields });
const trip = bookings => ({ shared: true, start: '2027-05-23', end: '2027-05-28', members, stops: [], bookings });
const arrival = [
  b('f1', { kind: 'flight', bookingStart: '2027-05-23', bookingEnd: '2027-05-24', bookingStartTime: '22:00', bookingEndTime: '09:05', travelers: ['me', 'maya'] }),
  b('f2', { kind: 'flight', bookingStart: '2027-05-24', bookingEnd: '2027-05-24', bookingStartTime: '08:00', bookingEndTime: '11:40', travelers: ['leo'] }),
  b('c1', { kind: 'car_rental', bookingStart: '2027-05-24', bookingStartTime: '12:00' }),
  b('h1', { category: 'stay', kind: '', bookingStart: '2027-05-24', bookingEnd: '2027-05-27', bookingStartTime: '15:00' })
];

test('arrival day lists flights, car and check-in in time order', () => {
  const items = bandItems(trip(arrival), '2027-05-24', 'me').filter(i => i.moment !== 'depart');
  assert.deepEqual(items.map(i => i.moment), ['arrive', 'arrive', 'pickup', 'checkin']);
  assert.deepEqual(items.map(i => i.time), ['09:05', '11:40', '12:00', '15:00']);
});

test('overnight flight appears on both days', () => {
  assert.deepEqual(bandItems(trip(arrival), '2027-05-23', 'me').map(i => i.moment), ['depart']);
  assert.ok(bandItems(trip(arrival), '2027-05-24', 'me').some(i => i.moment === 'arrive' && i.booking.id === 'f1'));
});

test('stay without end shows check-in only', () => {
  const t = trip([b('h', { category: 'stay', bookingStart: '2027-05-24' })]);
  assert.deepEqual(bandItems(t, '2027-05-24', 'me').map(i => i.moment), ['checkin']);
  assert.deepEqual(bandItems(t, '2027-05-25', 'me'), []);
});

test('untimed stay sorts after timed items', () => {
  const t = trip([b('h', { category: 'stay', bookingStart: '2027-05-24' }), b('f', { kind: 'flight', bookingStart: '2027-05-24', bookingStartTime: '18:00' })]);
  assert.deepEqual(bandItems(t, '2027-05-24', 'me').map(i => i.booking.id), ['f', 'h']);
});

test('middle days have no stay item', () => {
  assert.deepEqual(bandItems(trip(arrival), '2027-05-25', 'me'), []);
  assert.deepEqual(bandItems(trip(arrival), '2027-05-27', 'me').map(i => i.moment), ['checkout']);
});

test('mine marks flights I am on', () => {
  const items = bandItems(trip(arrival), '2027-05-24', 'me');
  const by = id => items.find(i => i.booking.id === id);
  assert.equal(by('f1').mine, true);
  assert.equal(by('f2').mine, false);
  assert.equal(by('c1').mine, false);
  assert.deepEqual(by('c1').who, []);
});

test('waitNote gives the gap to the next arrival', () => {
  const items = bandItems(trip(arrival), '2027-05-24', 'me').filter(i => i.moment !== 'depart');
  assert.deepEqual(waitNote(items, 0), { minutes: 155, otherWho: ['leo'] });
  assert.equal(waitNote(items, 1), null);
});

test('waitNote skips a pick-up between two arrivals on an unfiltered day', () => {
  const day = trip([
    b('d', { kind: 'flight', bookingStart: '2027-05-24', bookingStartTime: '07:00', travelers: ['me'] }),
    b('a1', { kind: 'flight', bookingStart: '2027-05-23', bookingEnd: '2027-05-24', bookingEndTime: '09:05', travelers: ['me', 'maya'] }),
    b('c', { kind: 'car_rental', bookingStart: '2027-05-24', bookingStartTime: '10:30' }),
    b('a2', { kind: 'flight', bookingStart: '2027-05-23', bookingEnd: '2027-05-24', bookingEndTime: '11:40', travelers: ['leo'] }),
    b('h', { category: 'stay', kind: '', bookingStart: '2027-05-24', bookingStartTime: '15:00' })
  ]);
  const items = bandItems(day, '2027-05-24', 'me');
  assert.deepEqual(items.map(i => i.moment), ['depart', 'arrive', 'pickup', 'arrive', 'checkin']);
  assert.equal(waitNote(items, 0), null);
  assert.deepEqual(waitNote(items, 1), { minutes: 155, otherWho: ['leo'] });
  assert.equal(waitNote(items, 2), null);
});

test('attractions never appear', () => {
  const t = trip([b('a', { category: 'attraction', kind: '', bookingStart: '2027-05-24', bookingStartTime: '10:00' })]);
  assert.deepEqual(bandItems(t, '2027-05-24', 'me'), []);
});

test('dateBookings leaves out a car rental on its pick-up day', () => {
  const car = b('c', { kind: 'car_rental', bookingStart: '2027-05-24', bookingEnd: '2027-05-26', date: '2027-05-24' });
  const t = trip([car]);
  assert.deepEqual(dateBookings(t, '2027-05-24'), []);
  assert.deepEqual(dateBookings(t, '2027-05-25').map(x => x.id), []);
  const other = { ...car, date: '2027-05-25' };
  assert.deepEqual(dateBookings(trip([other]), '2027-05-25').map(x => x.id), ['c']);
});
