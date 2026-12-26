import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfirmation } from '../import-booking.js';

const gmail = `Thanks! Your booking is confirmed at Example Lofts
Inbox
Confirmation number
1111111111
noreply@booking.com
Confirmation: 1111111111 PIN: 1234 (Confidential)
noreply@booking.com
Booking.com\tConfirmation: 2222222222
PIN: 4321 (Confidential)
&#x20;
&#x9;
Reservation details
Check-out\tSunday, January 3, 2027 (11:00 AM - 11:00 AM)
Your reservation\t2 nights, Two-Bedroom Suite
Cancellation cost
CAD 248.60
Price details
1 Two-Bedroom Suite
CAD 440
Total Price
CAD 554.80`;

test('imports the full reservation rather than Gmail preview details', () => {
  assert.deepEqual(readConfirmation(gmail, 'CAD'), {
    provider: 'Booking.com', title: 'Example Lofts', reference: '2222222222',
    date: '2027-01-01', endDate: '2027-01-03', cost: 55480, foreignPrice: '', category: 'stay'
  });
});

test('preserves the quoted price for review when the trip currency differs', () => {
  const draft = readConfirmation(gmail, 'USD');
  assert.equal(draft.cost, null);
  assert.equal(draft.foreignPrice, 'CAD 554.80');
});

test('retains Trip.com field imports', () => {
  const draft = readConfirmation('From: Trip.com\nHotel name: Example Hotel\nBooking number: TEST1000\nCheck-in: 2027-02-11\nTotal price: USD 88.50', 'USD');
  assert.deepEqual(draft, {
    provider: 'Trip.com', title: 'Example Hotel', reference: 'TEST1000',
    date: '2027-02-11', endDate: '', cost: 8850, foreignPrice: '', category: 'stay'
  });
});

test('imports Booking.com rentals with day-first pickup and drop-off dates', () => {
  const draft = readConfirmation(`From: email@cars.booking.com
Subject: Thanks! Your car rental with Example Rental is confirmed
Confirmation: EXAMPLE123
Pick-up

Thursday, 31 December 2026 13:00
Drop-off
Sunday, 03 January 2027 13:00`, 'CAD');
  assert.deepEqual(draft, {
    provider: 'Booking.com',
    title: 'Thanks! Your car rental with Example Rental is confirmed',
    reference: 'EXAMPLE123',
    date: '2026-12-31',
    endDate: '2027-01-03',
    cost: null,
    foreignPrice: '',
    category: 'transport'
  });
});
