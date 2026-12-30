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
    title: 'Car Rental',
    reference: 'EXAMPLE123',
    date: '2026-12-31',
    endDate: '2027-01-03',
    cost: null,
    foreignPrice: '',
    category: 'transport'
  });
});

test('reads confirmations from official sites: hotel', () => {
  const draft = readConfirmation(`From: Hotel Example Venezia <reservations@hotelexample.it>
Subject: Your reservation at Hotel Example Venezia
Dear guest, thank you for booking directly with us.
Reservation number: HX-20931
Arrival: 12.05.2027
Departure: 14.05.2027
2 nights, Double room
Total: €420,00`, 'EUR');
  assert.deepEqual(draft, { provider: 'Hotel Example Venezia', title: 'Hotel Example Venezia', reference: 'HX-20931',
    date: '2027-05-12', endDate: '2027-05-14', cost: 42000, foreignPrice: '', category: 'stay' });
});

test('reads confirmations from official sites: train and museum', () => {
  const train = readConfirmation(`From: noreply@examplerail.com
Subject: Your train ticket
PNR: QX7T2M
Departure: 12/05/2027 09:05 Milano Centrale
Arrival: 12:30 Venezia S. Lucia
Train 9547, Coach 6, Seat 12A
Total price: EUR 39.90`, 'EUR', { start: '2027-05-10', end: '2027-05-14' });
  assert.deepEqual([train.provider, train.reference, train.date, train.category, train.cost], ['Examplerail', 'QX7T2M', '2027-05-12', 'transport', 3990]);
  const museum = readConfirmation(`Example Museum of Art
Booking code: MUS44821
Date of visit: Monday 10 May 2027, 10:15
Admission tickets x2
Total: 30.00 USD`, 'EUR');
  assert.deepEqual([museum.provider, museum.title, museum.reference, museum.date, museum.category, museum.cost, museum.foreignPrice],
    ['', 'Example Museum of Art', 'MUS44821', '2027-05-10', 'attraction', null, 'USD 30.00']);
});

test('a slash date is read only when the order is clear', () => {
  assert.equal(readConfirmation('Booking code: ABCD1\nDate: 25/05/2027', 'EUR').date, '2027-05-25');
  assert.equal(readConfirmation('Booking code: ABCD1\nDate: 05/25/2027', 'EUR').date, '2027-05-25');
  assert.equal(readConfirmation('Booking code: ABCD1\nDate: 05/06/2027', 'EUR').date, '');
  assert.equal(readConfirmation('Booking code: ABCD1\nDate: 05/06/2027', 'EUR', { start: '2027-06-01', end: '2027-06-10' }).date, '2027-06-05');
});

test('does not take a sentence that starts with "hotel" as the hotel name', () => {
  const email = `Subject: Your stay at Hotel Aurora
Check-in: January 23, 2027
Check-out: January 29, 2027
If you need to change your booking, please contact the
hotel directly with the contact details provided in your confirmation.`;
  assert.equal(readConfirmation(email, 'EUR').title, 'Your stay at Hotel Aurora');
});

test('still reads a bare label laid out as a table or with a colon', () => {
  assert.equal(readConfirmation('Hotel\tHotel Aurora\nCheck-in: January 23, 2027', 'EUR').title, 'Hotel Aurora');
  assert.equal(readConfirmation('Hotel: Hotel Aurora\nCheck-in: January 23, 2027', 'EUR').title, 'Hotel Aurora');
  assert.equal(readConfirmation('Hotel\nHotel Aurora\nCheck-in: January 23, 2027', 'EUR').title, 'Hotel Aurora');
});
