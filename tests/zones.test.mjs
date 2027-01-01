import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveWallTime, wallTimeInZone } from '../zones.js';

test('resolves a Milan opening and gives the previous date in Los Angeles', () => {
  const opening = resolveWallTime('2027-02-11T08:00', 'Europe/Rome');
  assert.deepEqual(opening, { status: 'unique', instants: ['2027-02-11T07:00:00.000Z'] });
  assert.equal(wallTimeInZone(opening.instants[0], 'America/Los_Angeles'), '2027-02-10T23:00');
});

test('rejects a nonexistent Toronto opening during the spring clock change', () => {
  assert.deepEqual(resolveWallTime('2027-03-14T02:30', 'America/Toronto'), { status: 'gap', instants: [] });
});

test('offers both Toronto instants in chronological order during the autumn overlap', () => {
  const opening = resolveWallTime('2027-11-07T01:30', 'America/Toronto');
  assert.deepEqual(opening, { status: 'overlap', instants: ['2027-11-07T05:30:00.000Z', '2027-11-07T06:30:00.000Z'] });
  for (const instant of opening.instants) {
    assert.equal(wallTimeInZone(instant, 'America/Toronto'), '2027-11-07T01:30');
  }
});

test('handles a half-hour clock change and a skipped calendar day', () => {
  assert.deepEqual(resolveWallTime('2027-04-04T01:45', 'Australia/Lord_Howe'), {
    status: 'overlap', instants: ['2027-04-03T14:45:00.000Z', '2027-04-03T15:15:00.000Z']
  });
  assert.deepEqual(resolveWallTime('2011-12-30T09:00', 'Pacific/Apia'), { status: 'gap', instants: [] });
});

test('rejects invalid dates, out-of-range times, and invalid named zones', () => {
  for (const [wallTime, zone] of [
    ['2027-02-29T09:00', 'UTC'], ['2027-02-11T24:00', 'UTC'], ['2027-02-11T09:00', 'Milan'],
    ['2027-02-11T09:00', '+01:00'], ['2027-02-11T09:00Z', 'UTC'], ['', 'Europe/Rome']
  ]) {
    assert.deepEqual(resolveWallTime(wallTime, zone), { status: 'invalid', instants: [] });
  }
  assert.equal(wallTimeInZone('2027-02-11T07:00', 'UTC'), '');
  assert.equal(wallTimeInZone('2027-02-29T07:00Z', 'UTC'), '');
  assert.equal(wallTimeInZone('2027-02-11T24:00Z', 'UTC'), '');
  assert.equal(wallTimeInZone('2027-02-11T07:00:00Z', 'Milan'), '');
  assert.equal(wallTimeInZone('2027-02-11T08:00:00+01:00', 'UTC'), '2027-02-11T07:00');
});
