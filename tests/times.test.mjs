import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, durationText, flightMinutes } from '../times.js';

test('clockText formats English 12-hour', () => {
  assert.equal(clockText('15:00', 'en'), '3pm');
  assert.equal(clockText('10:30', 'en'), '10:30am');
  assert.equal(clockText('00:00', 'en'), '12am');
  assert.equal(clockText('12:00', 'en'), '12pm');
});

test('clockText uses 12-hour in Chinese', () => {
  assert.ok(clockText('15:00', 'zh-CN').includes('下午'));
});

test("flightMinutes uses each airport's zone", () => {
  assert.equal(flightMinutes({ from: 'LHR', to: 'VCE', startDate: '2027-01-23', startTime: '06:10', endDate: '2027-01-23', endTime: '09:05' }), 115);
});

test('overnight flight crosses the date', () => {
  assert.equal(flightMinutes({ from: 'JFK', to: 'LHR', startDate: '2027-01-23', startTime: '22:00', endDate: '2027-01-24', endTime: '10:00' }), 420);
});

test('unknown airport gives null', () => {
  assert.equal(flightMinutes({ from: 'XXX', to: 'VCE', startDate: '2027-01-23', startTime: '06:10', endDate: '2027-01-23', endTime: '09:05' }), null);
  assert.equal(flightMinutes({ from: 'LHR', to: 'VCE', startDate: '2027-01-23', startTime: '', endDate: '2027-01-23', endTime: '09:05' }), null);
});

test('durationText', () => {
  assert.equal(durationText(115, 'en'), '1h 55m');
  assert.equal(durationText(60, 'en'), '1h');
});
