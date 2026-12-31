import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maxFileBytes, sniffType } from '../files.js';
import { bookedWithFile, bookingRow } from '../plan.js';
import { href, parse } from '../router.js';

const bytes = text => new TextEncoder().encode(text);

test('file types come from the first bytes, not the name', () => {
  assert.equal(sniffType(bytes('%PDF-1.7\n')), 'application/pdf');
  assert.equal(sniffType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(sniffType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), 'image/jpeg');
  assert.equal(sniffType(bytes('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')), 'image/webp');
  assert.equal(sniffType(bytes('\u0000\u0000\u0000\u0018ftypheic')), 'image/heic');
  assert.equal(sniffType(bytes('<html><body>')), '');
  assert.equal(sniffType(bytes('RIFF\u0000\u0000\u0000\u0000WAVE')), '');
  assert.equal(maxFileBytes, 10 * 1024 * 1024);
});

test('bookings map to database columns with one placement', () => {
  const base = { title: ' Hotel ', category: 'stay', status: 'booked', stopId: 's1', date: '2027-05-12', bookingStart: '2027-05-12',
    bookingEnd: '', city: 'Venice', partySize: 2, reference: 'ABC', provider: 'Booking.com', url: 'http://example.com', notes: '' };
  const row = bookingRow(base);
  assert.equal(row.title, 'Hotel');
  assert.equal(row.stop_id, 's1');
  assert.equal(row.itinerary_date, null);
  assert.equal(row.reservation_start, '2027-05-12');
  assert.equal(row.reservation_end, null);
  assert.equal(row.confirmation_code, 'ABC');
  assert.equal(row.booking_url, null);
  assert.equal(row.party_size, 2);
  assert.equal(row.address, '');
  assert.equal(bookingRow({ ...base, address: ' Zatzerhofweg 4, 39040 Varna ' }).address, 'Zatzerhofweg 4, 39040 Varna');
  const onDay = bookingRow({ ...base, stopId: '', partySize: 0, url: 'https://example.com/b', status: 'whatever' });
  assert.deepEqual([onDay.stop_id, onDay.itinerary_date, onDay.party_size, onDay.booking_url, onDay.status], [null, '2027-05-12', null, 'https://example.com/b', 'todo']);
});

test('flight and train numbers are saved upper-cased; ferry names as typed', () => {
  const base = { title: 'x', category: 'transport', status: 'booked', from: 'lhr', to: 'vce' };
  assert.equal(bookingRow({ ...base, kind: 'flight', number: 'ba  2584' }).service_number, 'BA 2584');
  assert.equal(bookingRow({ ...base, kind: 'train', number: 'fr 9512', from: '', to: '' }).service_number, 'FR 9512');
  assert.equal(bookingRow({ ...base, kind: 'ferry', number: 'Moby Aki', from: '', to: '' }).service_number, 'Moby Aki');
  assert.equal(bookingRow({ ...base, kind: 'flight', number: 'BA 1', reference: 'QX7T2M' }).confirmation_code, '', 'a journey code is personal');
});

test('booking details are a sheet over Bookings', () => {
  assert.equal(href('booking', { tripId: 't', bookingId: 'b' }), '/trips/t/bookings/b');
  assert.deepEqual(parse('/trips/t/bookings/b'), { name: 'bookings', sheet: 'booking', params: { tripId: 't', bookingId: 'b' }, query: {} });
  assert.equal(parse('/trips/t/bookings').sheet, '');
});

test('attaching a ticket to a to-do marks it booked', () => {
  assert.equal(bookedWithFile({ id: 'b', status: 'todo' }).status, 'booked');
  const done = { id: 'b', status: 'booked' };
  assert.equal(bookedWithFile(done), done);
});

test('bookingRow upper-cases IATA and blanks journey codes', () => {
  const row = bookingRow({ title: 'Flight', category: 'transport', status: 'booked', kind: 'flight', number: 'BA 2584', from: 'lhr', to: 'vce', reference: 'X1' });
  assert.equal(row.kind, 'flight');
  assert.equal(row.service_number, 'BA 2584');
  assert.equal(row.depart_place, 'LHR');
  assert.equal(row.arrive_place, 'VCE');
  assert.equal(row.confirmation_code, '');
  const stay = bookingRow({ title: 'Hotel', category: 'stay', status: 'booked', reference: 'X1' });
  assert.equal(stay.kind, null);
  assert.equal(stay.confirmation_code, 'X1');
});
