import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { structuredDrafts } from '../email-structured.js';

const fixture = name => readFileSync(new URL('./fixtures/emails/' + name, import.meta.url), 'utf8');

test('Ryanair microdata gives one flight for two passengers', () => {
  assert.deepEqual(structuredDrafts(fixture('ryanair.html')), [
    { provider: 'Ryanair', reference: 'Q1KJ7Z', kind: 'flight', category: 'transport', number: 'FR 2618', from: 'STN', to: '', date: '2026-07-17', startTime: '06:20', endDate: '2026-07-17', endTime: '09:05' },
  ]);
});

test('FlixBus JSON-LD gives a bus', () => {
  assert.deepEqual(structuredDrafts(fixture('flixbus.html')), [
    { provider: 'Flix', reference: '3419587985', kind: 'bus', category: 'transport', number: 'UK066', from: 'London Stratford - Montfichet Road', to: 'Gatwick Airport (North Terminal)', date: '2026-12-06', startTime: '08:25', endDate: '2026-12-06', endTime: '09:30' },
  ]);
});

test('no markup gives no drafts', () => {
  assert.deepEqual(structuredDrafts('<p>hi</p>'), []);
});

test('a LodgingReservation gives a stay', () => {
  const ld = { '@type': 'LodgingReservation', reservationNumber: 'X1', reservationFor: { '@type': 'LodgingBusiness', name: 'Test Inn ', address: { '@type': 'PostalAddress', streetAddress: '1 Test St', addressLocality: 'Copenhagen ' } }, checkinTime: '2027-01-23T15:00:00', checkoutTime: '2027-01-25T11:00:00' };
  const [stay, ...rest] = structuredDrafts('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>');
  assert.equal(rest.length, 0);
  assert.deepEqual({ ...stay, address: undefined }, { category: 'stay', title: 'Test Inn', provider: 'Test Inn', reference: 'X1', date: '2027-01-23', startTime: '15:00', endDate: '2027-01-25', endTime: '11:00', address: undefined });
  assert.match(stay.address, /1 Test St/);
  assert.match(stay.address, /Copenhagen/);
});

test('a RentalCarReservation gives a rental', () => {
  const ld = { '@type': 'RentalCarReservation', reservationNumber: 'R9', reservationFor: { '@type': 'Car', rentalCompany: { name: 'Sixt' } }, pickupLocation: { name: 'Toronto Downtown' }, dropoffLocation: { name: 'Toronto Airport' }, pickupTime: '2027-02-01T10:00:00-05:00', dropoffTime: '2027-02-03T09:30:00-05:00' };
  const [car] = structuredDrafts('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>');
  assert.equal(car.provider, 'Sixt');
  assert.equal(car.from, 'Toronto Downtown');
  assert.equal(car.to, 'Toronto Airport');
  assert.equal(car.date, '2027-02-01');
  assert.equal(car.endDate, '2027-02-03');
});
