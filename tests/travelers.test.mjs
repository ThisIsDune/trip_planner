import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labels } from '../strings.js';
import { JOURNEYS, canWritePersonal, codeFor, sheetButtons, isBandBooking, isJourney, isOnBooking, journeyTitle, myMemberId, writableCodes, journeyCodes, normalizeJourney, duplicateImport, replacedFiles, sharedFiles, bandStart, personalFile, travelersOf } from '../travelers.js';

const members = [
  { id: 'a', userId: 'ua', state: 'active', role: 'organizer' },
  { id: 'b', userId: 'ub', state: 'active', role: 'editor' },
  { id: 'v', userId: 'uv', state: 'active', role: 'viewer' },
  { id: 'r', userId: 'ur', state: 'removed', role: 'editor' }
];
const shared = (role = 'editor') => ({ shared: true, role, members });
const local = { shared: false, members: [] };

test('travelersOf: empty means all active', () => {
  assert.deepEqual(travelersOf(shared(), { travelers: [] }), ['a', 'b', 'v']);
  assert.deepEqual(travelersOf(shared(), { travelers: ['b'] }), ['b']);
  assert.deepEqual(travelersOf(local, { travelers: [] }), []);
});

test('isOnBooking respects explicit rows', () => {
  assert.equal(isOnBooking(shared(), { travelers: ['b'] }, 'b'), true);
  assert.equal(isOnBooking(shared(), { travelers: ['b'] }, 'a'), false);
  assert.equal(isOnBooking(shared(), { travelers: [] }, 'a'), true);
  assert.equal(isOnBooking(shared(), { travelers: [] }, 'r'), false);
  assert.equal(isOnBooking(local, { travelers: [] }, ''), true);
});

test('myMemberId finds the active member for a user', () => {
  assert.equal(myMemberId(shared(), 'ub'), 'b');
  assert.equal(myMemberId(shared(), 'ur'), '');
  assert.equal(myMemberId(local, 'ub'), '');
});

test('codeFor uses personal codes on shared journeys and reference elsewhere', () => {
  const flight = { kind: 'flight', reference: 'REF', codes: { a: 'AAA' } };
  assert.equal(codeFor(shared(), flight, 'a'), 'AAA');
  assert.equal(codeFor(shared(), flight, 'b'), '');
  assert.equal(codeFor(local, flight, ''), 'REF');
  assert.equal(codeFor(shared(), { kind: null, category: 'stay', reference: 'H1' }, 'a'), 'H1');
  assert.equal(codeFor(shared(), { kind: 'car_rental', reference: 'C1', codes: {} }, 'a'), 'C1');
});

test('personalFile finds the newest file owned by a member', () => {
  const booking = { files: [{ id: 'f1', memberId: '' }, { id: 'f2', memberId: 'a' }] };
  assert.equal(personalFile(booking, 'a').id, 'f2');
  assert.equal(personalFile(booking, 'b'), null);
  assert.equal(personalFile({ files: [...booking.files, { id: 'f3', memberId: 'a' }] }, 'a').id, 'f3');
});

test('a new pass replaces the member\'s earlier personal files only', () => {
  const files = [{ id: 'shared', memberId: '' }, { id: 'old', memberId: 'a' }, { id: 'gone', memberId: 'a' }, { id: 'theirs', memberId: 'b' }];
  assert.deepEqual(replacedFiles(files, 'a', 1, ['gone']), ['old']);
  assert.deepEqual(replacedFiles(files, 'a', 0), []);
  assert.deepEqual(replacedFiles(files, null, 1), []);
});

test('shared files on a journey stay listed; personal ones do not', () => {
  const files = [{ id: 'eticket', memberId: '' }, { id: 'pass', memberId: 'a' }];
  assert.deepEqual(sharedFiles(shared(), { kind: 'flight', files }).map(f => f.id), ['eticket']);
  assert.deepEqual(sharedFiles(shared(), { category: 'stay', files }).map(f => f.id), ['eticket', 'pass']);
  assert.deepEqual(sharedFiles(local, { kind: 'flight', files: [{ id: 'mine', memberId: '' }] }), []);
});

test('journey form values: numbers upper-cased, flight places as codes, same-day end', () => {
  const flight = normalizeJourney({ kind: 'flight', number: ' ba  2584 ', from: 'lhr', to: ' vce', bookingStart: '2027-01-23', bookingEnd: '', bookingEndTime: '09:05' });
  assert.deepEqual([flight.number, flight.from, flight.to, flight.bookingEnd], ['BA 2584', 'LHR', 'VCE', '2027-01-23']);
  const train = normalizeJourney({ kind: 'train', number: 'fr 9512', from: 'Venezia', to: 'Milano', bookingStart: '2027-01-26', bookingEnd: '', bookingEndTime: '' });
  assert.deepEqual([train.number, train.to, train.bookingEnd], ['FR 9512', 'Milano', '']);
  assert.equal(normalizeJourney({ kind: 'ferry', number: ' Moby  Aki ', from: '', to: '' }).number, 'Moby  Aki');
  assert.deepEqual(normalizeJourney({ kind: '', category: 'stay', number: 'x', from: 'y', to: 'z' }), { kind: '', category: 'stay', number: '', from: '', to: '' });
  // A car rental's pick-up and return places stay, as typed.
  assert.deepEqual(normalizeJourney({ kind: 'car_rental', number: 'x', from: ' Venice Airport (VCE) ', to: '' }), { kind: 'car_rental', number: '', from: 'Venice Airport (VCE)', to: '' });
});

test('a re-imported journey is a duplicate by my code or by number and day', () => {
  const bookings = [
    { id: 'f', kind: 'flight', number: 'BA 2584', bookingStart: '2027-01-23', reference: '', codes: { a: 'QX7T2M' } },
    { id: 'h', category: 'stay', reference: 'HOTEL1', codes: {} }
  ];
  assert.equal(duplicateImport(bookings, { reference: 'qx7t2m' }), true);
  assert.equal(duplicateImport(bookings, { kind: 'flight', number: 'BA 2584', date: '2027-01-23', reference: 'OTHER' }), true);
  assert.equal(duplicateImport(bookings, { kind: 'flight', number: 'BA 2584', date: '2027-01-24' }), false);
  assert.equal(duplicateImport(bookings, { reference: 'HOTEL1' }), true);
  assert.equal(duplicateImport(bookings, { reference: 'HOTEL1' }, 'h'), false, 'the to-do being completed');
  assert.equal(duplicateImport(bookings, { reference: '' }), false);
});

test('canWritePersonal is false for viewers and for editors off the booking', () => {
  const booking = { travelers: ['a', 'b'] };
  assert.equal(canWritePersonal(shared('editor'), booking, 'b'), true);
  assert.equal(canWritePersonal(shared('viewer'), booking, 'v'), false);
  assert.equal(canWritePersonal(shared('editor'), { travelers: ['a'] }, 'b'), false);
  assert.equal(canWritePersonal(local, booking, ''), true);
});

test('band membership', () => {
  assert.equal(isJourney({ kind: 'train' }), true);
  assert.equal(isJourney({ kind: 'car_rental' }), false);
  assert.equal(isBandBooking({ kind: 'car_rental' }), true);
  assert.equal(isBandBooking({ kind: null, category: 'stay' }), true);
  assert.equal(isBandBooking({ kind: null, category: 'activity' }), false);
});

test('journeyTitle builds flight and train titles', () => {
  assert.equal(journeyTitle({ kind: 'flight', number: 'BA 2584', to: 'VCE' }), 'BA 2584 VCE');
  assert.equal(journeyTitle({ kind: 'train', number: 'FR 9512', to: 'Milano Centrale' }), 'FR 9512 Milano Centrale');
  assert.equal(journeyTitle({ kind: 'flight', number: '', to: 'VCE' }), '');
  assert.equal(journeyTitle({ kind: 'flight', number: 'BA 1' }), 'BA 1');
});

test('writableCodes: only the caller\'s own code, and only when the caller is on the booking', () => {
  const codes = { a: 'A', b: 'B', c: 'C' };
  assert.deepEqual(writableCodes(codes, ['a', 'b'], 'c'), {});
  assert.deepEqual(writableCodes(codes, ['a', 'b'], ''), {});
  assert.deepEqual(writableCodes(codes, ['a', 'b'], 'a'), { a: 'A' }, 'never another traveler\'s code');
  assert.deepEqual(writableCodes({ b: 'B' }, ['a', 'b'], 'a'), {});
});

test('myMemberId returns blank for a missing user', () => {
  assert.equal(myMemberId({ shared: true, members: [{ id: 'x', userId: undefined, state: 'active' }] }, undefined), '');
});

test('sheetButtons: a traveler on a shared flight gets Edit, Remove me and Delete', () => {
  const flight = { kind: 'flight', travelers: ['a', 'b'], files: [] };
  assert.deepEqual(sheetButtons(shared(), flight, 'b'), { edit: true, removeMe: true, delete: true });
  assert.deepEqual(sheetButtons(shared(), { kind: 'train', travelers: [], files: [] }, 'b'), { edit: true, removeMe: true, delete: true }, 'no rows means everyone');
});

test('sheetButtons: the sole traveler gets Delete and no Remove me', () => {
  assert.deepEqual(sheetButtons(shared(), { kind: 'flight', travelers: ['b'], files: [] }, 'b'), { edit: true, removeMe: false, delete: true });
  assert.deepEqual(sheetButtons(local, { kind: 'flight', travelers: [], files: [] }, ''), { edit: true, removeMe: false, delete: true }, 'device trip');
});

test('sheetButtons: viewer on flight gets no buttons', () => {
  const flight = { kind: 'flight', travelers: ['a', 'v'], files: [{ id: 'f', memberId: 'v' }] };
  assert.deepEqual(sheetButtons(shared('viewer'), flight, 'v'), { edit: false, removeMe: false, delete: false });
});

test('sheetButtons: an editor off the flight edits but cannot delete; the organizer deletes any journey', () => {
  const flight = { kind: 'ferry', travelers: ['b'], files: [{ id: 'f', memberId: 'b' }] };
  assert.deepEqual(sheetButtons(shared(), { ...flight, travelers: ['a'] }, 'b'), { edit: true, removeMe: false, delete: false });
  assert.deepEqual(sheetButtons(shared('organizer'), flight, 'a'), { edit: true, removeMe: false, delete: true });
});

test('sheetButtons: any editor deletes a booking that is not a journey', () => {
  assert.deepEqual(sheetButtons(shared(), { kind: 'stay', travelers: ['a'], files: [] }, 'b'), { edit: true, removeMe: false, delete: true });
  assert.deepEqual(sheetButtons(shared('viewer'), { kind: 'stay', travelers: [], files: [] }, 'v'), { edit: false, removeMe: false, delete: false });
});

test('sheetButtons: local trip flight and a stay with a file get Edit and Delete only', () => {
  const flight = { kind: 'flight', files: [{ id: 'f', memberId: '' }] };
  assert.deepEqual(sheetButtons(local, flight, ''), { edit: true, removeMe: false, delete: true });
  const stay = { category: 'stay', files: [{ id: 'f', memberId: '' }] };
  assert.deepEqual(sheetButtons(shared(), stay, 'b'), { edit: true, removeMe: false, delete: true });
});

test('a journey\'s reference is the saver\'s own code only', () => {
  assert.deepEqual(journeyCodes({ kind: 'flight', reference: ' NEW ' }, ['a', 'b'], 'a'), { a: 'NEW' });
  assert.deepEqual(journeyCodes({ kind: 'flight', reference: '' }, ['a', 'b'], 'a'), { a: '' }, 'clearing my code');
  assert.deepEqual(journeyCodes({ kind: 'flight', reference: '' }, ['b'], 'a'), {});
  assert.deepEqual(journeyCodes({ kind: 'stay', reference: 'X' }, ['b'], 'a'), {});
  assert.throws(() => journeyCodes({ kind: 'flight', reference: 'QX7T2M' }, ['b'], 'a'), { message: 'codeNeedsTraveler' });
  assert.throws(() => journeyCodes({ kind: 'train', reference: '' }, ['b'], 'a', 1), { message: 'ticketNeedsTraveler' });
});

test('band bookings pinned to a day keep it as their start date', () => {
  assert.equal(bandStart({ category: 'stay', date: '2027-05-24' }), '2027-05-24');
  assert.equal(bandStart({ kind: 'flight', bookingStart: '2027-05-23', date: '2027-05-24' }), '2027-05-23');
  assert.equal(bandStart({ category: 'attraction', date: '2027-05-24' }), '');
  assert.equal(bandStart({ category: 'attraction', date: '2027-05-24' }, true), '2027-05-24');
});

test('isJourney counts buses', () => {
  assert.equal(isJourney({ kind: 'bus' }), true);
});

test('every journey kind has its words in strings.js', () => {
  for (const kind of JOURNEYS) {
    assert.ok(labels[kind + 'Word']?.[0] && labels[kind + 'Word']?.[1], `${kind}Word`);
    assert.ok(labels['who_' + kind]?.[0] && labels['who_' + kind]?.[1], `who_${kind}`);
  }
});
