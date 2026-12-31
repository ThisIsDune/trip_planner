import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { offeredFiles, readEmail } from '../email-import.js';
import { maxFileBytes } from '../files.js';
import { readConfirmation } from '../import-booking.js';
import { journeyTitle } from '../travelers.js';

const fixture = name => readFileSync(new URL('./fixtures/emails/' + name, import.meta.url), 'utf8');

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

test('merges a structured flight with the sender\'s text without doubling it', () => {
  const draft = readEmail({ from: 'Itinerary@ryanair.com', html: fixture('ryanair.html'), text: fixture('ryanair.txt') }, 'CAD');
  assert.deepEqual([draft.number, draft.from, draft.to, draft.foreignPrice, draft.reference], ['FR 2618', 'STN', 'CPH', 'GBP 203.46', 'Q1KJ7Z']);
  assert.ok(!draft.legs?.length);
});

test('FlixBus is a bus', () => {
  const draft = readEmail({ html: fixture('flixbus.html') }, 'CAD');
  assert.equal(draft.kind, 'bus');
  assert.equal(draft.number, 'UK066');
  assert.equal(draft.title, journeyTitle({ number: 'UK066', to: 'Gatwick Airport (North Terminal)' }));
});

test('Trip.com gives two legs with airline references', () => {
  const draft = readEmail({ text: fixture('tripcom-9863.txt') }, 'CAD');
  assert.equal(draft.legCount, 2);
  assert.deepEqual([draft.legIndex, draft.kind, draft.category, draft.reference], [1, 'flight', 'transport', '4E32UJ']);
  assert.deepEqual([draft.legs[0].legIndex, draft.legs[0].number, draft.legs[0].reference], [2, 'BR 015', '4E32UJ']);
});

test('pasted Vueling text reads the same flight', () => {
  const draft = readEmail({ text: fixture('vueling.txt') }, 'EUR');
  assert.deepEqual([draft.number, draft.from, draft.startTime], ['VY 2016', 'BCN', '20:35']);
});

test('a notice gives null', () => {
  assert.equal(readEmail({ text: fixture('wizz-notice.txt') }, 'CAD'), null);
});

test('an unknown sender falls back to readConfirmation', () => {
  assert.deepEqual(readEmail({ text: gmail }, 'CAD'), readConfirmation(gmail, 'CAD'));
  const text = 'Example admission\nVisit date: 2027-01-02';
  assert.deepEqual(readEmail({ text }, 'CAD'), readConfirmation(text, 'CAD'));
});

test('Booking.com hotel price in another currency', () => {
  const text = fixture('booking-hotel.txt');
  assert.equal(readConfirmation(text, 'CAD').foreignPrice, 'DKK 3,263.49');
  assert.equal(readEmail({ text }, 'CAD').foreignPrice, 'DKK 3,263.49');
});

test('attachments ride on the first leg only', () => {
  const attachments = [{ name: 'ticket.pdf', messageId: 'message', attachmentId: 'attachment', size: 1024, offer: true }];
  const draft = readEmail({ text: fixture('tripcom-9863.txt'), attachments }, 'CAD');
  assert.deepEqual(draft.attachments, attachments);
  assert.equal(Object.hasOwn(draft.legs[0], 'attachments'), false);
});

const flightMarkup = (...flights) => `<script type="application/ld+json">${JSON.stringify(flights.map(([airline, flightNumber, departureTime, arrivalCode]) => ({
  '@type': 'FlightReservation',
  reservationFor: {
    airline: { iataCode: airline }, flightNumber, departureTime,
    arrivalAirport: { iataCode: arrivalCode }
  }
})))}</script>`;

test('structured journey order wins over sender order and each flight keeps its own fields', () => {
  const html = flightMarkup(['BR', '015', '2023-09-23T00:50:00', 'TPE'], ['AC', '793', '2023-09-22T18:30:00', 'LAX']);
  const draft = readEmail({ from: 'confirmation@trip.com', html, text: fixture('tripcom-9863.txt') }, 'CAD');
  assert.deepEqual([draft.number, draft.from, draft.to, draft.date], ['BR 015', 'LAX', 'TPE', '2023-09-23']);
  assert.deepEqual([draft.legs[0].number, draft.legs[0].from, draft.legs[0].to, draft.legs[0].date], ['AC 793', 'YYZ', 'LAX', '2023-09-22']);
});

test('a single structured journey fills only its matching sender leg', () => {
  const html = flightMarkup(['BR', '015', '2023-09-23T00:50:00', 'NRT']);
  const draft = readEmail({ from: 'confirmation@trip.com', html, text: fixture('tripcom-9863.txt') }, 'CAD');
  assert.deepEqual([draft.number, draft.from, draft.to, draft.date], ['AC 793', 'YYZ', 'LAX', '2023-09-22']);
  assert.deepEqual([draft.legs[0].number, draft.legs[0].from, draft.legs[0].to, draft.legs[0].date], ['BR 015', 'LAX', 'NRT', '2023-09-23']);
});

test('a single-leg sender can fill the first structured leg only', () => {
  const html = flightMarkup(['FR', '2618', '2026-07-17T06:20:00'], ['FR', '2619', '2026-07-24T11:00:00']);
  const draft = readEmail({ from: 'Itinerary@ryanair.com', html, text: fixture('ryanair.txt') }, 'CAD');
  assert.equal(draft.to, 'CPH');
  assert.equal(draft.legs[0].to, '');
  assert.equal(draft.legs[0].date, '2026-07-24');
  assert.equal(draft.legs[0].foreignPrice, 'GBP 203.46');
});

test('empty and subject-only mail gives null', () => {
  assert.equal(readEmail({}, 'CAD'), null);
  assert.equal(readEmail({ from: 'updates@example.test', subject: 'News and updates' }, 'CAD'), null);
});

test('generic Paste preserves confirmations with only a date or only a reference', () => {
  for (const text of ['Visit date: 2027-01-02', 'Booking reference: TEST123']) {
    assert.deepEqual(readEmail({ text }, 'CAD'), readConfirmation(text, 'CAD'));
  }
});

test('a Wizz notice gives null in either body format', () => {
  const envelope = { from: 'notification@wizzair.com', subject: 'Check-in contact' };
  assert.equal(readEmail({ ...envelope, text: 'Review your check-in contact.' }, 'CAD'), null);
  assert.equal(readEmail({ ...envelope, html: '<p>Check-in contact</p>' }, 'CAD'), null);
});

const repeatedVueling = fixture('vueling.txt').replace(
  '11 October 2022\nBCN', '11 October 2022\nMAD\nLHR\n10:35h\n12:10h\nVY2016\nReturn\n11 October 2022\nBCN'
);

test('same-number flights on the same day match by departure time across reordered sources', () => {
  const html = flightMarkup(['VY', '2016', '2022-10-11T20:35:00'], ['VY', '2016', '2022-10-11T10:35:00']);
  const draft = readEmail({ from: 'confirmation@vueling.com', html, text: repeatedVueling }, 'EUR');
  assert.deepEqual([draft.from, draft.to, draft.endTime], ['BCN', 'GRX', '22:10']);
  assert.deepEqual([draft.legs[0].from, draft.legs[0].to, draft.legs[0].endTime], ['MAD', 'LHR', '12:10']);
});

test('ambiguous same-number flights do not inherit another departure’s route or arrival time', () => {
  const html = flightMarkup(['VY', '2016', '2022-10-11'], ['VY', '2016', '2022-10-11T10:35:00']);
  const draft = readEmail({ from: 'confirmation@vueling.com', html, text: repeatedVueling }, 'EUR');
  assert.ok(!draft.from && !draft.to && !draft.endTime);
  assert.deepEqual([draft.legs[0].from, draft.legs[0].to, draft.legs[0].endTime], ['MAD', 'LHR', '12:10']);
});

test('a hotel and a single flight do not form a two-leg itinerary', () => {
  const hotel = {
    '@type': 'LodgingReservation', reservationNumber: 'HOTEL1',
    reservationFor: { name: 'Example Hotel' }, checkinTime: '2027-01-01'
  };
  const html = `<script type="application/ld+json">${JSON.stringify(hotel)}</script>`
    + flightMarkup(['VY', '2016', '2027-01-02T20:35:00']);
  const draft = readEmail({ html }, 'EUR');
  assert.deepEqual([draft.category, draft.title, draft.reference], ['stay', 'Example Hotel', 'HOTEL1']);
  assert.ok(!draft.legs?.length);
});

test('multi-journey structured lists contain flights and omit stays', () => {
  const hotel = { '@type': 'LodgingReservation', reservationNumber: 'HOTEL1', reservationFor: { name: 'Example Hotel' } };
  const html = `<script type="application/ld+json">${JSON.stringify(hotel)}</script>`
    + flightMarkup(['VY', '2016', '2027-01-02T20:35:00'], ['VY', '2017', '2027-01-04T20:35:00']);
  const draft = readEmail({ html }, 'EUR');
  assert.equal(draft.legCount, 2);
  assert.deepEqual([draft.number, draft.legs[0].number], ['VY 2016', 'VY 2017']);
});

test('offers PDFs only, receipts unticked, large files left out', () => {
  const parts = [
    { filename: 'Itinerary.pdf', mimeType: 'application/pdf', body: { attachmentId: 'itinerary', size: 117428 } },
    { filename: 'E-receipt.pdf', mimeType: 'application/pdf', body: { attachmentId: 'receipt', size: 115219 } },
    { filename: 'Boarding-Pass.png', mimeType: 'image/png', body: { attachmentId: 'image', size: 115219 } },
    { filename: 'Huge.pdf', mimeType: 'application/pdf', body: { attachmentId: 'huge', size: 11 * 1024 * 1024 } },
    { mimeType: 'text/html', body: { data: 'PHA-' } }
  ];
  assert.deepEqual(offeredFiles(parts, 'email'), [
    { name: 'Itinerary.pdf', messageId: 'email', attachmentId: 'itinerary', size: 117428, offer: true },
    { name: 'E-receipt.pdf', messageId: 'email', attachmentId: 'receipt', size: 115219, offer: false }
  ]);
});

test('requires a name, attachment ID and valid size for a PDF offer', () => {
  const parts = [
    { filename: 'Boarding Pass.PDF', mimeType: 'application/octet-stream', body: { attachmentId: 'by-name', size: maxFileBytes } },
    { filename: '发票', mimeType: 'application/pdf', body: { attachmentId: 'by-type', size: 100 } },
    { filename: '', mimeType: 'application/pdf', body: { attachmentId: 'missing-name', size: 100 } },
    { filename: 'Inline.pdf', mimeType: 'application/pdf', body: { data: 'ABC', size: 3 } },
    { filename: 'Unspecified.pdf', body: { attachmentId: 'missing-size' } },
    { filename: 'Empty.pdf', body: { attachmentId: 'empty', size: 0 } }
  ];
  assert.deepEqual(offeredFiles(parts, 'email'), [
    { name: 'Boarding Pass.PDF', messageId: 'email', attachmentId: 'by-name', size: maxFileBytes, offer: true },
    { name: '发票', messageId: 'email', attachmentId: 'by-type', size: 100, offer: false }
  ]);
});
