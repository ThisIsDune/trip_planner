import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canWritePersonal, codeFor, sheetButtons, isBandBooking, isJourney, isOnBooking, journeyTitle, myMemberId, writableCodes, bookingCodes, bandStart, personalFile, travelersOf } from '../travelers.js';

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

test('personalFile finds the file owned by a member', () => {
  const booking = { files: [{ id: 'f1', memberId: '' }, { id: 'f2', memberId: 'a' }] };
  assert.equal(personalFile(booking, 'a').id, 'f2');
  assert.equal(personalFile(booking, 'b'), null);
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

test('writableCodes: none when the caller is off the booking, else only travelers', () => {
  const codes = { a: 'A', b: 'B', c: 'C' };
  assert.deepEqual(writableCodes(codes, ['a', 'b'], 'c'), {});
  assert.deepEqual(writableCodes(codes, ['a', 'b'], ''), {});
  assert.deepEqual(writableCodes(codes, ['a', 'b'], 'a'), { a: 'A', b: 'B' });
});

test('myMemberId returns blank for a missing user', () => {
  assert.equal(myMemberId({ shared: true, members: [{ id: 'x', userId: undefined, state: 'active' }] }, undefined), '');
});

test('sheetButtons: editor on shared flight gets attachPass and removeMe', () => {
  const flight = { kind: 'flight', travelers: ['a', 'b'], files: [] };
  assert.deepEqual(sheetButtons(shared(), flight, 'b'), { primary: 'attachPass', secondary: 'removeMe', edit: true });
  const withPass = { ...flight, files: [{ id: 'f', memberId: 'b' }] };
  assert.equal(sheetButtons(shared(), withPass, 'b').primary, 'openPass');
});

test('sheetButtons: viewer on flight gets openPass only when a file exists, never removeMe', () => {
  const flight = { kind: 'flight', travelers: ['a', 'v'], files: [] };
  assert.deepEqual(sheetButtons(shared('viewer'), flight, 'v'), { primary: null, secondary: null, edit: false });
  const withPass = { ...flight, files: [{ id: 'f', memberId: 'v' }] };
  assert.deepEqual(sheetButtons(shared('viewer'), withPass, 'v'), { primary: 'openPass', secondary: null, edit: false });
});

test('sheetButtons: editor off the flight gets edit and no delete', () => {
  const flight = { kind: 'flight', travelers: ['a'], files: [{ id: 'f', memberId: 'a' }] };
  assert.deepEqual(sheetButtons(shared(), flight, 'b'), { primary: null, secondary: null, edit: true });
});

test('sheetButtons: local trip flight gets delete, a stay opens its shared file', () => {
  const flight = { kind: 'flight', files: [] };
  assert.deepEqual(sheetButtons(local, flight, ''), { primary: 'attachPass', secondary: 'delete', edit: true });
  assert.equal(sheetButtons(local, { ...flight, files: [{ id: 'f', memberId: '' }] }, '').primary, 'openPass');
  const stay = { category: 'stay', files: [{ id: 'f', memberId: '' }] };
  assert.deepEqual(sheetButtons(shared(), stay, 'b'), { primary: 'openFile', secondary: 'delete', edit: true });
});

test('reference fills missing traveler codes only', () => {
  assert.deepEqual(bookingCodes({ kind: 'flight', reference: 'NEW' }, ['a', 'b'], { a: 'OLD' }), { b: 'NEW' });
  assert.deepEqual(bookingCodes({ kind: 'flight', reference: ' ' }, ['a', 'b'], {}), {});
  assert.deepEqual(bookingCodes({ kind: 'stay', reference: 'X' }, ['a'], {}), {});
});

test('band bookings pinned to a day keep it as their start date', () => {
  assert.equal(bandStart({ category: 'stay', date: '2027-05-24' }), '2027-05-24');
  assert.equal(bandStart({ kind: 'flight', bookingStart: '2027-05-23', date: '2027-05-24' }), '2027-05-23');
  assert.equal(bandStart({ category: 'attraction', date: '2027-05-24' }), '');
  assert.equal(bandStart({ category: 'attraction', date: '2027-05-24' }, true), '2027-05-24');
});
