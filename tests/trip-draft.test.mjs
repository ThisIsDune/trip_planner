import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTripDraft, sameTrips, tripFromDraft } from '../trip-draft.js';
import { matchingTasks } from '../matching.js';
import { totals } from '../model.js';

const fixture = {
  version: 1, title: 'Italy', destination: 'Milan and Venice', start: '2027-05-10', end: '2027-05-14', currency: 'EUR',
  stops: [
    { ref: 'cathedral', title: 'Milan Cathedral', date: '2027-05-10', city: 'Milan', latitude: 45.4642, longitude: 9.1916 },
    { ref: 'hotel', title: 'Hotel check-in', date: '2027-05-12', city: 'Venice' },
    { ref: 'cafe', title: 'Try a local café' }
  ],
  bookingTasks: [
    { title: 'Book Venice hotel', category: 'stay', stopRef: 'hotel', bookingStart: '2027-05-12', bookingEnd: '2027-05-14' }
  ]
};

test('turns a reviewed draft into an editable trip with local booking links', () => {
  const parsed = readTripDraft('```json\n' + JSON.stringify(fixture) + '\n```');
  const trip = tripFromDraft(parsed);
  assert.deepEqual(trip.stops.map(stop => stop.title), fixture.stops.map(stop => stop.title));
  assert.equal(trip.stops[2].date, '');
  assert.equal(trip.stops[0].latitude, 45.4642);
  assert.equal(trip.bookings[0].stopId, trip.stops[1].id);
  assert.equal(trip.bookings[0].status, 'todo');
  assert.equal(totals(trip).total, 0);
});

test('rejects broken references, invalid coordinates, and dates beyond the trip', () => {
  const brokenLink = structuredClone(fixture);
  brokenLink.bookingTasks[0].stopRef = 'missing';
  assert.throws(() => readTripDraft(JSON.stringify(brokenLink)), /bookingTasks\[0\]\.stopRef/);
  const invalidCoordinates = structuredClone(fixture);
  invalidCoordinates.stops[0].longitude = 181;
  assert.throws(() => readTripDraft(JSON.stringify(invalidCoordinates)), /longitude/);
  const invalidDate = structuredClone(fixture);
  invalidDate.stops[0].date = '2027-05-15';
  assert.throws(() => readTripDraft(JSON.stringify(invalidDate)), /stops\[0\]\.date/);
});

test('suggests pending bookings of the right category and overlapping dates', () => {
  const trip = tripFromDraft(readTripDraft(JSON.stringify(fixture)));
  assert.deepEqual(matchingTasks(trip, { category: 'stay', date: '2027-05-13' }), trip.bookings);
  assert.deepEqual(matchingTasks(trip, { category: 'stay', date: '2027-05-15' }), []);
  assert.deepEqual(matchingTasks(trip, { category: 'transport', date: '2027-05-13' }), []);
  trip.bookings[0].status = 'booked';
  assert.deepEqual(matchingTasks(trip, { category: 'stay', date: '2027-05-13' }), []);
});

test('finds trips that match a draft by name and dates', () => {
  const trips = [{ id: 'a', title: 'TEST  Phase 4 check', start: '2027-05-10', end: '2027-05-14' }, { id: 'b', title: 'test phase 4 check', start: '2027-05-10', end: '2027-05-15' }];
  assert.deepEqual(sameTrips(trips, { title: ' Test Phase 4 Check ', start: '2027-05-10', end: '2027-05-14' }).map(trip => trip.id), ['a']);
  assert.deepEqual(sameTrips(trips, { title: 'Other', start: '2027-05-10', end: '2027-05-14' }), []);
});
