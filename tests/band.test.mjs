import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandItems, endOf, onBandDay, waitNote, waitWording } from '../band.js';
import { labels } from '../strings.js';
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
  assert.deepEqual(waitNote(items, 0), { minutes: 155, otherWho: ['leo'], moment: 'arrive', kind: 'flight' });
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
  assert.deepEqual(waitNote(items, 1), { minutes: 155, otherWho: ['leo'], moment: 'arrive', kind: 'flight' });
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

test('a same-day journey with a landing time but no end date shows when it lands', () => {
  const flight = b('s', { kind: 'flight', bookingStart: '2027-05-24', bookingStartTime: '06:10', bookingEndTime: '09:05', travelers: ['me'] });
  assert.equal(endOf(flight), '2027-05-24');
  assert.equal(onBandDay(flight, '2027-05-24'), true);
  assert.deepEqual(bandItems(trip([flight]), '2027-05-24', 'me').map(i => `${i.moment} ${i.time}`), ['depart 06:10', 'arrive 09:05']);
  assert.equal(endOf(b('h', { category: 'stay', bookingStart: '2027-05-24', bookingEndTime: '11:00' })), '', 'a stay needs its own check-out date');
  assert.equal(endOf(b('f', { kind: 'flight', bookingStart: '2027-05-24' })), '', 'no end time, no end');
});

// Renders a wait note the way the band does, from the real strings.
const sentence = (wait, myId, lang = 0) => {
  const names = { maya: 'Maya', leo: 'Leo' };
  const { key, names: ids } = waitWording(wait, myId);
  const locale = lang ? 'zh-Hans' : 'en';
  const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(ids.map(id => id === myId ? labels.youInList[lang] : names[id]));
  return labels[key][lang].replace(/\{(\w+)\}/g, (_, name) => ({ time: '2h', names: list, kind: labels[(wait.kind || 'flight') + 'Word'][lang] })[name]);
};

test('wait notes read naturally for you, one other traveler and several', () => {
  const arrive = (otherWho, kind = 'flight') => ({ minutes: 120, otherWho, moment: 'arrive', kind });
  const depart = (otherWho, kind = 'flight') => ({ minutes: 120, otherWho, moment: 'depart', kind });
  assert.equal(sentence(arrive(['me']), 'me'), '2h until you land');
  assert.equal(sentence(arrive(['leo']), 'me'), '2h until Leo lands');
  assert.equal(sentence(arrive(['maya', 'leo']), 'me'), '2h until Maya and Leo land');
  assert.equal(sentence(arrive(['me', 'leo']), 'me'), '2h until you and Leo land');
  assert.equal(sentence(arrive(['leo'], 'train'), 'me'), '2h until Leo arrives');
  assert.equal(sentence(arrive(['me'], 'ferry'), 'me'), '2h until you arrive');
  assert.equal(sentence(depart(['me']), 'me'), '2h before your flight');
  assert.equal(sentence(depart(['leo'], 'train'), 'me'), '2h before Leo’s train');
  assert.equal(sentence(depart(['maya', 'leo'], 'ferry'), 'me'), '2h before Maya and Leo’s ferry');
  assert.equal(sentence(depart(['me', 'leo']), 'me'), '2h before your flight with Leo');
  assert.equal(sentence(arrive([]), ''), '2h until you land', 'a device trip has one traveler');
  assert.equal(sentence(arrive(['leo']), 'me', 1), '2h后Leo降落');
  assert.equal(sentence(depart(['me']), 'me', 1), '2h后你的航班出发');
  assert.equal(sentence(depart(['leo'], 'train'), 'me', 1), '2h后Leo的火车出发');
  assert.equal(sentence(arrive(['me', 'leo'], 'train'), 'me', 1), '2h后你和Leo抵达');
});

const order = (bookings, day) => bandItems(trip(bookings), day, 'me').map(i => `${i.booking.id} ${i.moment} ${i.time}`);

test('band: a westward flight lands at an earlier clock time but shows after it leaves', () => {
  const flight = b('f', { kind: 'flight', from: 'HND', to: 'LAX', bookingStart: '2027-05-24', bookingStartTime: '10:00', bookingEndTime: '04:30', travelers: ['me'] });
  const hotel = b('h', { category: 'stay', kind: 'stay', bookingStart: '2027-05-20', bookingEnd: '2027-05-24', bookingEndTime: '08:00' });
  const car = b('c', { kind: 'car_rental', from: 'LAX Airport', bookingStart: '2027-05-24', bookingStartTime: '06:00' });
  assert.deepEqual(order([car, flight, hotel], '2027-05-24'),
    ['h checkout 08:00', 'f depart 10:00', 'f arrive 04:30', 'c pickup 06:00'], 'Tokyo check-out, flight, then the LAX car');
});

test('band: a stay with no zone goes where the traveler is at that clock time', () => {
  const flight = b('f', { kind: 'flight', from: 'LHR', to: 'YYZ', bookingStart: '2027-05-24', bookingStartTime: '13:06', bookingEndTime: '17:15', travelers: ['me'] });
  const hotel = b('h', { category: 'stay', kind: 'stay', bookingStart: '2027-05-24', bookingEnd: '2027-05-27', bookingStartTime: '18:00' });
  const lunch = b('t', { category: 'stay', kind: 'stay', bookingStart: '2027-05-20', bookingEnd: '2027-05-24', bookingEndTime: '11:00' });
  assert.deepEqual(order([hotel, flight, lunch], '2027-05-24'), ['t checkout 11:00', 'f depart 13:06', 'f arrive 17:15', 'h checkin 18:00']);
});

test('band: two arrivals from different zones sort by real time, and the wait is real minutes', () => {
  // Maya lands in New York at 14:00 ET (18:00 UTC); I land in Chicago at 13:30 CT (18:30 UTC).
  const maya = b('m', { kind: 'flight', from: 'LHR', to: 'JFK', bookingStart: '2027-05-24', bookingStartTime: '09:00', bookingEndTime: '14:00', travelers: ['maya'] });
  const mine = b('n', { kind: 'flight', from: 'JFK', to: 'ORD', bookingStart: '2027-05-24', bookingStartTime: '11:00', bookingEndTime: '13:30', travelers: ['me'] });
  const items = bandItems(trip([mine, maya]), '2027-05-24', 'me').filter(i => i.moment === 'arrive');
  assert.deepEqual(items.map(i => i.booking.id), ['m', 'n']);
  assert.equal(waitNote(items, 0).minutes, 30);
});

test('band: a day with no known airports keeps clock order', () => {
  const train = b('r', { kind: 'train', from: 'Milano', to: 'Venezia', bookingStart: '2027-05-24', bookingStartTime: '09:00', bookingEndTime: '11:25' });
  const hotel = b('h', { category: 'stay', kind: 'stay', bookingStart: '2027-05-24', bookingEnd: '2027-05-26', bookingStartTime: '15:00' });
  assert.deepEqual(order([hotel, train], '2027-05-24'), ['r depart 09:00', 'r arrive 11:25', 'h checkin 15:00']);
});

test('band: a car at an airport named in full takes that airport\'s zone', () => {
  const flight = b('f', { kind: 'flight', from: 'HND', to: 'LAX', bookingStart: '2027-05-24', bookingStartTime: '10:00', bookingEndTime: '04:30', travelers: ['me'] });
  const car = b('c', { kind: 'car_rental', from: 'Los Angeles International Airport', bookingStart: '2027-05-24', bookingStartTime: '06:00' });
  const hotel = b('h', { category: 'stay', kind: 'stay', bookingStart: '2027-05-20', bookingEnd: '2027-05-24', bookingEndTime: '08:00' });
  assert.deepEqual(order([car, flight, hotel], '2027-05-24'), ['h checkout 08:00', 'f depart 10:00', 'f arrive 04:30', 'c pickup 06:00']);
});
