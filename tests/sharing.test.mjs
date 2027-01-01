import assert from 'node:assert/strict';
import { test } from 'node:test';
import { can, canEditContent, fromServer, inviteLink, pendingInvites, readInviteToken, reconcile, rosterRows, tripPatch, tripValues } from '../sharing.js';
import { classify } from '../api.js';
import { href, parse } from '../router.js';

const row = (id, revision = 1, extra = {}) => ({ id, title: 'Trip ' + id, destination: '', start: '2027-05-10', end: '2027-05-14',
  currency: 'EUR', image: null, revision, version: 1, role: 'editor', members: [], ...extra });

test('roles map to capabilities, and device trips stay fully editable', () => {
  const shared = role => fromServer(row('t', 1, { role }));
  assert.equal(can(shared('viewer'), 'read'), true);
  assert.equal(can(shared('viewer'), 'edit'), false);
  assert.equal(can(shared('editor'), 'edit'), true);
  assert.equal(can(shared('editor'), 'manage'), false);
  assert.equal(can(shared('organizer'), 'manage'), true);
  assert.equal(can(null, 'read'), false);
  const device = { id: 'd', stops: [] };
  assert.equal(can(device, 'manage'), true);
  assert.equal(canEditContent(device), true);
  assert.equal(canEditContent(shared('organizer')), true);
  assert.equal(canEditContent(shared('viewer')), false);
});

test('server rows take the shape the screens use', () => {
  const trip = fromServer(row('t', 4, { image: null }));
  assert.equal(trip.shared, true);
  assert.equal(trip.image, '');
  assert.deepEqual([trip.stops, trip.bookings, trip.expenses, trip.invites], [[], [], [], []]);
  assert.equal(trip.revision, 4);
});

test('reconcile keeps cached content until a fresh snapshot, and reports lost trips', () => {
  const stops = [{ id: 's', date: '2027-05-10', title: 'Duomo' }];
  const cached = [
    { ...fromServer(row('a', 3), { invites: [{ id: 'i' }], stops }), complete: true },
    { ...fromServer(row('b', 1), { invites: [{ id: 'j' }] }), complete: true },
    fromServer(row('gone'))
  ];
  const { trips, removed } = reconcile(cached, [row('a', 3), row('b', 2), row('new')], 99);
  assert.deepEqual(removed, ['gone']);
  assert.deepEqual(trips.map(trip => trip.id), ['a', 'b', 'new']);
  assert.deepEqual(trips[0].stops, stops);
  assert.equal(trips[0].complete, true);
  assert.deepEqual(trips[1].invites, [{ id: 'j' }], 'stale copy still shown');
  assert.equal(trips[1].complete, undefined, 'but marked for a new snapshot');
  assert.deepEqual(trips[2].stops, []);
  assert.equal(trips[2].syncedAt, 99);
});

test('content permissions: editors change plans, bookings and the ledger; device trips have no ledger', () => {
  const shared = role => fromServer(row('t', 1, { role }));
  assert.equal(canEditContent(shared('editor'), 'plan'), true);
  assert.equal(canEditContent(shared('viewer'), 'plan'), false);
  assert.equal(canEditContent(shared('editor'), 'bookings'), true);
  assert.equal(canEditContent(shared('viewer'), 'bookings'), false);
  assert.equal(canEditContent(shared('organizer'), 'expenses'), true);
  assert.equal(canEditContent(shared('editor'), 'expenses'), true);
  assert.equal(canEditContent(shared('viewer'), 'expenses'), false);
  assert.equal(canEditContent({ id: 'd' }, 'bookings'), true);
  assert.equal(canEditContent({ id: 'd' }, 'expenses'), false);
});

test('roster lists active members, organizer first, and marks the viewer', () => {
  const members = [
    { id: '1', userId: 'u1', name: 'Viewer', role: 'viewer', state: 'active' },
    { id: '2', userId: 'u2', name: 'Gone', role: 'editor', state: 'removed' },
    { id: '3', userId: 'u3', name: 'Editor', role: 'editor', state: 'active' },
    { id: '4', userId: 'u4', name: 'Org', role: 'organizer', state: 'active' },
    { id: '5', userId: 'u5', name: 'Later editor', role: 'editor', state: 'active' }
  ];
  const rows = rosterRows(members, 'u3');
  assert.deepEqual(rows.map(person => person.name), ['Org', 'Editor', 'Later editor', 'Viewer']);
  assert.deepEqual(rows.map(person => person.self), [false, true, false, false]);
});

test('pending invites exclude used, revoked and expired links', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  const invites = [
    { id: 'ok', expiresAt: '2027-01-05T00:00:00Z' },
    { id: 'used', expiresAt: '2027-01-05T00:00:00Z', redeemedAt: '2027-01-01T00:00:00Z' },
    { id: 'revoked', expiresAt: '2027-01-05T00:00:00Z', revokedAt: '2027-01-01T00:00:00Z' },
    { id: 'expired', expiresAt: '2027-01-01T11:59:59Z' }
  ];
  assert.deepEqual(pendingInvites(invites, now).map(invite => invite.id), ['ok']);
});

test('invite tokens travel only in the fragment', () => {
  const token = 'ab'.repeat(32);
  const link = inviteLink('https://trip-manager-9zx.pages.dev', token);
  assert.equal(link, 'https://trip-manager-9zx.pages.dev/join#' + token);
  assert.equal(new URL(link).search, '');
  assert.equal(readInviteToken(new URL(link).hash), token);
  assert.equal(readInviteToken('#' + token.toUpperCase()), null);
  assert.equal(readInviteToken('#trip/abc/budget'), null);
  assert.equal(readInviteToken(''), null);
  assert.equal(parse('/join').name, 'join');
  assert.equal(href('join'), '/join');
});

test('trip editor values map to columns and back', () => {
  const patch = tripPatch({ title: '  Milan  ', destination: ' Italy ', start: '2027-05-10', end: '2027-05-12', currency: 'EUR' });
  assert.deepEqual(patch, { title: 'Milan', destination: 'Italy', start_date: '2027-05-10', end_date: '2027-05-12', currency: 'EUR' });
  assert.deepEqual(tripValues({ ...patch, version: 2 }), { title: 'Milan', destination: 'Italy', start: '2027-05-10', end: '2027-05-12', currency: 'EUR' });
});

test('API failures become messages the traveler can act on', () => {
  assert.equal(classify({ message: 'TypeError: Failed to fetch' }), 'offlineSave');
  assert.equal(classify({ code: '42501', message: 'forbidden' }), 'forbidden');
  assert.equal(classify({ code: 'P0001', message: 'organizer_fixed' }), 'organizerFixed');
  assert.equal(classify({ code: 'P0001', message: 'too_many_invites' }), 'tooManyInvites');
  assert.equal(classify({ code: '23514', message: 'violates check constraint' }), 'invalidInput');
  assert.equal(classify({ code: 'XX000', message: 'boom' }), 'saveError');
  assert.equal(classify({ code: 'PGRST204', message: "Could not find the 'opens_at' column of 'booking' in the schema cache" }), 'bookingOpeningUnavailable');
  assert.equal(classify({ code: 'PGRST205', message: "Could not find the table 'public.booking_reminder' in the schema cache" }), 'reminderStorageUnavailable');
  assert.equal(classify({ code: 'PGRST204', message: "Could not find the 'other' column of 'booking' in the schema cache" }), 'saveError');
});

test('copies saved before Phase 4 are refetched, and bookings always have file lists', () => {
  const old = { ...fromServer(row('t', 3)), complete: true, bookings: [{ id: 'b', title: 'Hotel' }] };
  const { trips } = reconcile([old], [row('t', 3)], 1);
  assert.equal(trips[0].complete, undefined);
  assert.deepEqual(trips[0].bookings[0].files, []);
  const fresh = { ...old, bookings: [{ id: 'b', title: 'Hotel', files: [] }] };
  assert.equal(reconcile([fresh], [row('t', 3)], 1).trips[0].complete, true);
});
