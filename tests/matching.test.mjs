import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeTask, matchingTasks, taskRange } from '../matching.js';

const trip = {
  start: '2027-05-10', end: '2027-05-14',
  stops: [
    { id: 's1', date: '2027-05-10', city: 'Milan', title: 'Cathedral' },
    { id: 's2', date: '2027-05-12', city: 'Venice', title: 'Hotel check-in' }
  ],
  bookings: [
    { id: 'b1', title: 'Milan hotel', category: 'stay', status: 'todo', stopId: 's1', date: '', bookingStart: '2027-05-10', bookingEnd: '2027-05-12', city: '', reference: '', files: [], notes: '' },
    { id: 'b2', title: 'Hotel Danieli', category: 'stay', status: 'todo', stopId: 's2', date: '', bookingStart: '', bookingEnd: '', city: 'Venice', reference: '', files: [{ id: 'f1' }], notes: 'Ask for canal view' },
    { id: 'b3', title: 'Train to Venice', category: 'transport', status: 'todo', stopId: '', date: '2027-05-12', bookingStart: '', bookingEnd: '', city: '', reference: 'ABC123', files: [], notes: '' },
    { id: 'b4', title: 'Done hotel', category: 'stay', status: 'booked', stopId: '', date: '2027-05-12', city: '', reference: '', files: [], notes: '' }
  ]
};
const ids = list => list.map(booking => booking.id);

test('the to-do range falls back from reservation dates to the linked stop and itinerary date', () => {
  assert.deepEqual(taskRange(trip, trip.bookings[0]), { start: '2027-05-10', end: '2027-05-12' });
  assert.deepEqual(taskRange(trip, trip.bookings[1]), { start: '2027-05-12', end: '2027-05-12' });
  assert.deepEqual(taskRange(trip, trip.bookings[2]), { start: '2027-05-12', end: '2027-05-12' });
});

test('matches only open to-dos of the same category with overlapping dates', () => {
  assert.deepEqual(ids(matchingTasks(trip, { category: 'stay', date: '2027-05-12', endDate: '2027-05-13' })), ['b1', 'b2']);
  assert.deepEqual(ids(matchingTasks(trip, { category: 'stay', date: '2027-05-13', endDate: '2027-05-14' })), []);
  assert.deepEqual(ids(matchingTasks(trip, { category: 'transport', date: '2027-05-12' })), ['b3']);
  assert.deepEqual(ids(matchingTasks(trip, { category: 'attraction', date: '2027-05-12' })), []);
});

test('a different known city rules a to-do out; the same city ranks it first', () => {
  assert.deepEqual(ids(matchingTasks(trip, { category: 'stay', date: '2027-05-12', city: 'venice' })), ['b2']);
  assert.deepEqual(ids(matchingTasks(trip, { category: 'stay', date: '2027-05-12', city: 'Milan' })), ['b1']);
});

test('a matching identifier or title words rank a to-do first', () => {
  const more = { ...trip, bookings: [...trip.bookings, { ...trip.bookings[2], id: 'b5', reference: '', title: 'Ferry' }] };
  assert.deepEqual(ids(matchingTasks(more, { category: 'transport', date: '2027-05-12', reference: 'abc123' })), ['b3', 'b5']);
  assert.deepEqual(ids(matchingTasks(more, { category: 'transport', date: '2027-05-12', title: 'Ferry ticket' })), ['b5', 'b3']);
  assert.deepEqual(ids(matchingTasks(trip, { category: 'stay', date: '2027-05-12', title: 'Hotel Danieli Venice' })), ['b2', 'b1']);
});

test('a confirmed match keeps the booking ID, stop link, date and files', () => {
  const task = trip.bookings[1];
  const done = completeTask(task, { id: 'other', title: 'Hotel Danieli', reference: 'XYZ9', stopId: '', date: '2027-05-13', files: [], notes: 'Paid' });
  assert.equal(done.id, 'b2');
  assert.equal(done.stopId, 's2');
  assert.equal(done.date, '');
  assert.deepEqual(done.files, [{ id: 'f1' }]);
  assert.equal(done.status, 'booked');
  assert.equal(done.reference, 'XYZ9');
  assert.equal(done.notes, 'Ask for canal view\nPaid');
});
