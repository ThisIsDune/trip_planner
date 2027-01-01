import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookingOpening, nextBookingOpening } from '../booking-opening.js';
import { bookingRow } from '../plan.js';

test('booking opening requires an explicit overlap choice and saves the exact instant', () => {
  const input = { date: '2027-11-07', time: '01:30', zone: 'America/Toronto' };
  assert.throws(() => bookingOpening(input), { message: 'openingChoose' });
  const opensAt = '2027-11-07T06:30:00.000Z';
  const opening = bookingOpening({ ...input, choice: opensAt });
  assert.deepEqual(opening, { opensAt, opensAtLocal: '2027-11-07T01:30', opensZone: 'America/Toronto' });
  const row = bookingRow({ title: 'Dinner', category: 'restaurant', ...opening });
  assert.deepEqual([row.opens_at, row.opens_at_local, row.opens_zone], [opensAt, '2027-11-07T01:30', 'America/Toronto']);
});

test('rejects a missing or skipped venue time and clears all opening fields together', () => {
  assert.throws(() => bookingOpening({ date: '2027-03-14' }), { message: 'openingIncomplete' });
  assert.throws(() => bookingOpening({ date: '2027-03-14', time: '02:30', zone: 'America/Toronto' }), { message: 'openingGap' });
  const row = bookingRow({ title: 'Dinner', category: 'restaurant', ...bookingOpening({}) });
  assert.deepEqual([row.opens_at, row.opens_at_local, row.opens_zone], [null, null, null]);
  assert.equal(Object.hasOwn(bookingRow({ title: 'Older booking' }), 'opens_at'), false);
});

test('features only the earliest future opening on the to-book list', () => {
  const booking = (id, day, status = 'todo') => ({ id, status, opensZone: 'UTC', opensAt: `2027-01-${day}T12:00:00Z` });
  const bookings = [booking('later', '04'), booking('confirmed', '02', 'booked'), booking('past', '01'), booking('next', '03')];
  assert.equal(nextBookingOpening(bookings, Date.parse('2027-01-01T12:00:00Z')).id, 'next');
  assert.equal(nextBookingOpening(bookings, Date.parse('2027-01-05T00:00:00Z')), undefined);
});
