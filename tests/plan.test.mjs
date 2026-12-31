import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cities, dayRows, filterIdeas, flexibleOrder, ideas, outsideTrip, stopsOutside, ticketDateMismatch, leadCard } from '../itinerary.js';
import { fromSnapshot } from '../sharing.js';
import { href, parse } from '../router.js';

const sharedTrip = fromSnapshot({
  trip: { id: 't', title: 'Italy', start: '2027-05-10', end: '2027-05-14', currency: 'EUR', revision: 3, version: 1, role: 'editor' },
  members: [],
  stops: [
    { id: 'a', date: '2027-05-10', time: '09:00', title: 'Duomo', city: 'Milan', position: 0 },
    { id: 'b', date: '2027-05-10', time: '', title: 'Walk', city: 'Milan', position: 1 },
    { id: 'c', date: '2027-05-10', time: '', title: 'Gelato', city: 'Milan', position: 2 },
    { id: 'h', date: '2027-05-12', time: '', title: 'Hotel', city: 'Venice', position: 0, sourceIdeaId: 'i2' }
  ],
  ideas: [
    { id: 'i1', title: 'Café', city: 'Venice', suggested: '2027-05-13' },
    { id: 'i2', title: 'Hotel', city: 'Venice', suggested: '', scheduledStopId: 'h', scheduledDate: '2027-05-12' },
    { id: 'i3', title: 'Boat', city: 'Venice', suggested: '' },
    { id: 'i4', title: 'Lake', city: 'Como', suggested: '' }
  ],
  bookings: [{ id: 'k', title: 'Venice hotel', category: 'stay', stopId: 'h', date: '', bookingStart: '2027-05-11', files: [] }]
}, 1);

test('shared ideas exclude scheduled ones until their stop is removed', () => {
  assert.deepEqual(ideas(sharedTrip).map(idea => idea.id), ['i1', 'i3', 'i4']);
  assert.deepEqual(ideas({ stops: [{ id: 'x', date: '' }, { id: 'y', date: '2027-01-01' }] }).map(idea => idea.id), ['x']);
});

test('Idea Hub filters combine city and suggested day', () => {
  const list = ideas(sharedTrip);
  assert.deepEqual(filterIdeas(list, { city: 'venice' }).map(idea => idea.id), ['i1', 'i3']);
  assert.deepEqual(filterIdeas(list, { day: '2027-05-13' }).map(idea => idea.id), ['i1']);
  assert.deepEqual(filterIdeas(list, { day: 'any' }).map(idea => idea.id), ['i3', 'i4']);
  assert.deepEqual(filterIdeas(list, { city: 'Como', day: 'any' }).map(idea => idea.id), ['i4']);
  assert.deepEqual(filterIdeas(list, { city: 'Como', day: '2027-05-13' }), []);
  assert.deepEqual(cities(sharedTrip), ['Milan', 'Venice', 'Como']);
});

test('moving a ticketed stop flags a reservation dated another day', () => {
  const hotel = sharedTrip.stops.find(stop => stop.id === 'h');
  assert.deepEqual(ticketDateMismatch(sharedTrip, hotel).map(booking => booking.id), ['k']);
  assert.deepEqual(ticketDateMismatch(sharedTrip, hotel, '2027-05-11'), []);
});

test('shrinking previews the stops that go back to Idea Hub', () => {
  assert.deepEqual(stopsOutside(sharedTrip, '2027-05-10', '2027-05-11').map(stop => stop.id), ['h']);
  assert.deepEqual(stopsOutside(sharedTrip, '2027-05-10', '2027-05-14'), []);
  const unlinked = { ...sharedTrip, start: '2027-05-12', stops: [] };
  assert.equal(outsideTrip(unlinked, sharedTrip.bookings[0]), true);
  assert.equal(outsideTrip(sharedTrip, sharedTrip.bookings[0]), false);
});

test('reordering sends the day\'s flexible stops in their new order', () => {
  assert.deepEqual(flexibleOrder(sharedTrip, 'c', -1), ['c', 'b']);
  assert.equal(flexibleOrder(sharedTrip, 'b', -1), null);
  assert.equal(flexibleOrder(sharedTrip, 'a', 1), null, 'timed stops follow their time');
});

test('an open day leads with ideas for its city', () => {
  const card = leadCard(sharedTrip, '2027-05-13');
  assert.equal(card.type, 'open');
  assert.deepEqual(card.ideas.map(idea => idea.id), ['i1', 'i3']);
});

test('stop and idea sheets are routes over the workspace', () => {
  const link = href('move', { tripId: 't', stopId: 's 1' }, { date: '2027-05-10' });
  assert.equal(link, '/trips/t/stops/s%201/move?date=2027-05-10');
  assert.deepEqual(parse(link), { name: 'itinerary', sheet: 'move', params: { tripId: 't', stopId: 's 1' }, query: { date: '2027-05-10' } });
  assert.equal(parse(href('location', { tripId: 't', stopId: 's' })).name, 'map');
  assert.equal(parse(href('newIdea', { tripId: 't' })).sheet, 'newIdea');
  assert.deepEqual(parse(href('scheduleIdea', { tripId: 't', ideaId: 'i' })).params, { tripId: 't', ideaId: 'i' });
  assert.equal(parse('/trips/t/stops').name, 'missing');
});

test('day plan: untimed bookings first, timed bookings at their time among the stops', () => {
  const stops = [{ id: 'a', time: '09:00' }, { id: 'b', time: '' }, { id: 'c', time: '14:00' }];
  const bookings = [{ id: 'lunch', bookingStartTime: '12:30' }, { id: 'pass', bookingStartTime: '' }, { id: 'dinner', bookingStartTime: '19:30' }, { id: 'early', bookingStartTime: '08:00' }];
  assert.deepEqual(dayRows(stops, bookings).map(row => row.stop?.id ?? row.booking.id), ['pass', 'early', 'a', 'b', 'lunch', 'c', 'dinner']);
  assert.deepEqual(dayRows([], []), []);
});

test('bookingRow upper-cases a bus number', async () => {
  const { bookingRow } = await import('../plan.js');
  assert.equal(bookingRow({ kind: 'bus', number: 'uk 066', category: 'transport', title: 'x' }).service_number, 'UK 066');
});
