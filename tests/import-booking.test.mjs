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
    date: '2027-01-01', endDate: '2027-01-03', cost: 55480, foreignPrice: '', category: 'stay',
    kind: '', number: '', from: '', to: '', startTime: '', endTime: '11:00'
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
    date: '2027-02-11', endDate: '', cost: 8850, foreignPrice: '', category: 'stay',
    kind: '', number: '', from: '', to: '', startTime: '', endTime: ''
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
    provider: 'Example Rental',
    title: 'Car Rental',
    reference: 'EXAMPLE123',
    date: '2026-12-31',
    endDate: '2027-01-03',
    cost: null,
    foreignPrice: '',
    category: 'transport',
    kind: 'car_rental', number: '', from: '', to: '', startTime: '13:00', endTime: '13:00',
    bookedVia: 'Booking.com', pickUpAddress: '', returnAddress: ''
  });
});

// Laid out like Booking.com's car hire email after Gmail's HTML is turned into text (cells end in tabs).
const recordGo = `From: "Booking.com" <email@cars.booking.com>
Subject: Thanks! Your car rental with Record+Go at Orio Al Serio International Airport is confirmed
Confirmation: 756787241
Yuyao, your car hire for Orio Al Serio International Airport is confirmed!
The counter staff will need to see your voucher when you pick your car up.
When you pick your car up, you'll need:
MG ZS  or similar
\tAutomatic gearbox\t
Pick-up\t
\tSaturday, 23 January 2027 13:00\t
Orio Al Serio International Airport
Via Aldo Moro 9-11, Orio Al Serio, Bergamo, Italy, 24050
Drop-off\t
\tFriday, 29 January 2027 19:00\t
Bergamo Centrale
Piazzale Guglielmo Marconi 1, Bergamo, Italy, 24122
Main driver
Yuyao Song
Total price\tGBP 203.77`;

test('a rental reads its company, places and addresses, not just the booking site', () => {
  const draft = readConfirmation(recordGo, 'EUR', { start: '2027-01-23', end: '2027-01-29' });
  assert.equal(draft.provider, 'Record Go');
  assert.equal(draft.bookedVia, 'Booking.com');
  assert.deepEqual([draft.from, draft.pickUpAddress], ['Orio Al Serio International Airport', 'Via Aldo Moro 9-11, Orio Al Serio, Bergamo, Italy, 24050']);
  assert.deepEqual([draft.to, draft.returnAddress], ['Bergamo Centrale', 'Piazzale Guglielmo Marconi 1, Bergamo, Italy, 24122']);
  assert.deepEqual([draft.date, draft.startTime, draft.endDate, draft.endTime], ['2027-01-23', '13:00', '2027-01-29', '19:00']);
});

test('a rental company line wins over the subject', () => {
  const draft = readConfirmation('Subject: Your car rental is confirmed\nSupplier: Sixt\nPick-up\n23 January 2027 10:00\nDrop-off\n25 January 2027 10:00', 'EUR');
  assert.deepEqual([draft.provider, draft.bookedVia], ['Sixt', '']);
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
    date: '2027-05-12', endDate: '2027-05-14', cost: 42000, foreignPrice: '', category: 'stay',
    kind: '', number: '', from: '', to: '', startTime: '', endTime: '' });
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

test('reads check-in and check-out times', () => {
  const draft = readConfirmation('Hotel name: Hotel Aurora\nCheck-in: Saturday, January 23, 2027 (from 15:00)\nCheck-out: Friday, January 29, 2027 (until 11:00)', 'EUR');
  assert.deepEqual([draft.startTime, draft.endTime], ['15:00', '11:00']);
});

test('reads 12-hour times', () => {
  const draft = readConfirmation('Hotel name: Hotel Aurora\nCheck-in: 2027-01-23 3:00 PM\nCheck-out: 2027-01-24 12:30 AM', 'EUR');
  assert.deepEqual([draft.startTime, draft.endTime], ['15:00', '00:30']);
});

test('reads a flight', () => {
  const draft = readConfirmation(`Booking reference: QX7T2M
Flight number: ba 2584
London Heathrow (LHR) → Venice (VCE)
Departs 23 Jan 2027 06:10
Arrives 23 Jan 2027 09:05`, 'EUR');
  assert.deepEqual([draft.category, draft.kind, draft.number, draft.from, draft.to, draft.title, draft.date, draft.endDate, draft.startTime, draft.endTime],
    ['transport', 'flight', 'BA 2584', 'LHR', 'VCE', 'BA 2584 VCE', '2027-01-23', '2027-01-23', '06:10', '09:05']);
});

test('reads a train', () => {
  const draft = readConfirmation(`From: Example Rail <noreply@examplerail.com>
Train number: FR 9512
From: Venezia S. Lucia
To: Milano Centrale
Departure 26/01/2027 10:25`, 'EUR', { start: '2027-01-20', end: '2027-01-30' });
  assert.deepEqual([draft.category, draft.kind, draft.number, draft.from, draft.to, draft.title, draft.date, draft.startTime],
    ['transport', 'train', 'FR 9512', 'Venezia S. Lucia', 'Milano Centrale', 'FR 9512 Milano Centrale', '2027-01-26', '10:25']);
});

test('a ferry, and a route of two airport codes without a flight label', () => {
  assert.equal(readConfirmation('Ferry: GN 41\nTo: Split\nDeparture: 2027-05-12 21:00', 'EUR').kind, 'ferry');
  const draft = readConfirmation('Booking code: ABCD1\nRoute: LHR – VCE\nDate: 2027-01-23', 'EUR');
  assert.deepEqual([draft.kind, draft.from, draft.to, draft.category], ['flight', 'LHR', 'VCE', 'transport']);
});

test('rental keeps pick-up and drop-off times', () => {
  const draft = readConfirmation('Subject: Your car rental is confirmed\nPick-up\nThursday, 31 December 2026 13:00\nDrop-off\nSunday, 03 January 2027 09:30', 'CAD');
  assert.deepEqual([draft.kind, draft.startTime, draft.endTime], ['car_rental', '13:00', '09:30']);
});

test('a dash between two words or currencies is not a flight route', () => {
  const museum = readConfirmation('Example Museum of Art\nBooking code: MUS44821\nOpen TUE – SUN\nDate of visit: 2027-05-10 10:15\nAdmission tickets x2', 'EUR');
  assert.deepEqual([museum.category, museum.kind, museum.from, museum.to], ['attraction', '', '', '']);
  const tour = readConfirmation('Guided tour of the old town\nBooking code: TOUR1234\nPrice USD – EUR rates apply\nDate of visit: 2027-05-10', 'EUR');
  assert.deepEqual([tour.category, tour.kind], ['attraction', '']);
});

test('a hotel that mentions a train or flights in passing stays a stay', () => {
  const hotel = readConfirmation('Hotel name: Hotel Aurora\nCheck-in: 2027-01-23\nCheck-out: 2027-01-25\nShuttle from the train station, ferry to the island, flight delays are not our concern.', 'EUR');
  assert.deepEqual([hotel.category, hotel.kind, hotel.number], ['stay', '', '']);
});

test('a same-day journey without a landing time keeps a blank end date', () => {
  const draft = readConfirmation('Flight number: BA 2584\nLHR → VCE\nDeparts 23 Jan 2027 06:10', 'EUR');
  assert.deepEqual([draft.date, draft.endDate, draft.endTime], ['2027-01-23', '', '']);
});

test('a time or date after the label is not a service number', () => {
  const at = readConfirmation('Booking reference: QX7T2M\nFlight at 10:30\nLHR → VCE\nDate: 2027-01-23', 'EUR');
  assert.equal(at.number, '');
  assert.notEqual(at.title, 'AT 10 VCE');
  const dated = readConfirmation('Booking reference: QX7T2M\nFlight: 2027-01-23\nLHR → VCE', 'EUR');
  assert.equal(dated.number, '');
  assert.equal(readConfirmation('Flight: at 10\nLHR → VCE\nDate: 2027-01-23', 'EUR').number, '', 'an English word is not a carrier');
  assert.equal(readConfirmation('Flight: 2584\nLHR → VCE\nDate: 2027-01-23', 'EUR').number, '', 'a flight needs its carrier');
  assert.equal(readConfirmation('Flight number: 2584\nLHR → VCE\nDate: 2027-01-23', 'EUR').number, '2584');
  assert.equal(readConfirmation('Flight: BA 2584\nLHR → VCE\nDate: 2027-01-23', 'EUR').number, 'BA 2584');
  assert.equal(readConfirmation('Train: 9547\nDeparture: 2027-05-12 09:05', 'EUR').number, '9547', 'trains may be bare numbers');
});

test('reads ISO date-times', () => {
  const stay = readConfirmation('Hotel name: Hotel Aurora\nCheck-in: 2027-01-23T15:00:00\nCheck-out: 2027-01-25T11:00:00', 'EUR');
  assert.deepEqual([stay.date, stay.endDate, stay.startTime, stay.endTime], ['2027-01-23', '2027-01-25', '15:00', '11:00']);
  const flight = readConfirmation('Flight number: BA 2584\nLHR → VCE\nDeparts: 2027-01-23T06:10:00\nArrives: 2027-01-23T09:05:00', 'EUR');
  assert.deepEqual([flight.startTime, flight.endTime, flight.endDate], ['06:10', '09:05', '2027-01-23']);
});

test('a To: line in the email header is not the destination', () => {
  const draft = readConfirmation(`From: Example Rail <noreply@examplerail.com>
To: Yuyao Song
Subject: Your train ticket
Train number: FR 9512
Departure station: Venezia S. Lucia
Arrival station: Milano Centrale
Departure: 2027-01-26 10:25`, 'EUR');
  assert.deepEqual([draft.from, draft.to, draft.title], ['Venezia S. Lucia', 'Milano Centrale', 'FR 9512 Milano Centrale']);
  const plain = readConfirmation('To: Yuyao Song\nSubject: Ferry booking\nFerry: GN 41\nTo: Split\nDeparture: 2027-05-12 21:00', 'EUR');
  assert.equal(plain.to, 'Split');
});

test('a stay keeps its address and phone from the reservation details', () => {
  const draft = readConfirmation(`From: noreply@booking.com
Subject: Thanks! Your booking is confirmed at Moarhof - Apartments and moar
Reservation details
Check-in\tSaturday, January 23, 2027 (3:00 PM - 11:30 PM)\t
Check-out\tFriday, January 29, 2027 (7:00 AM - 10:00 AM)\t
Your reservation\t6 nights, One-Bedroom Apartment\t
Location\t15 Eisackstraße, 39040 Varna, Italy\t
Phone\t+39 346 966 3808\t
Contact\tEmail property\t
Total price\t£755.63`, 'EUR');
  assert.deepEqual([draft.title, draft.address, draft.phone], ['Moarhof - Apartments and moar', '15 Eisackstraße, 39040 Varna, Italy', '+39 346 966 3808']);
  assert.deepEqual([draft.date, draft.startTime, draft.endDate, draft.endTime], ['2027-01-23', '15:00', '2027-01-29', '07:00']);
});

test('a location that is not an address is left out', () => {
  const draft = readConfirmation('Reservation details\nCheck-in\tSaturday, January 23, 2027\nLocation\tSee map\nPhone\tCall us', 'EUR');
  assert.equal(draft.address, undefined);
  assert.equal(draft.phone, undefined);
});

// Laid out like Trip.com's flight confirmation as Gmail gives it (names and numbers made up).
const tripFlights = `From: Trip.com <en_flight@trip.com>
Subject: Flight Booking Confirmed
Booking No. 11112222333
Booking number:\t11112222333
PIN\t1234
Booking Details
ALEX TRAVELER ( Adult ticket )
1 . Taipei - Shanghai   Sep 28
Airline Booking Reference ABCDE1
2 . Shanghai - Chengdu   Sep 28
Airline Booking Reference FGHIJ2
Flight Info
All departure/arrival times are in local time.
September 28, 2027|Taipei - Shanghai - Chengdu
12:20

Taipei Songshan AirportT1\t
\t
Shanghai Airlines   FM802
2 hr 15 mins
14:35

Sep 28, 2027

Shanghai Pudong International AirportT1
Transfer: 2 hr 5 mins
16:40

Shanghai Pudong International AirportT1\t
\t
Shanghai Airlines   FM9543
3 hr 25 mins
20:05

Sep 28, 2027

Chengdu Tianfu International AirportT2
Baggage Allowance
·Please arrive at Taipei Songshan Airport at least 3hr before departure.`;

test('an itinerary email with two flights gives one draft per flight', () => {
  const first = readConfirmation(tripFlights, 'CAD', { start: '2027-09-27', end: '2027-10-05' });
  const pick = draft => [draft.kind, draft.number, draft.from, draft.to, draft.date, draft.startTime, draft.endDate, draft.endTime, draft.reference, draft.title];
  assert.deepEqual(pick(first), ['flight', 'FM 802', 'TSA', 'PVG', '2027-09-28', '12:20', '2027-09-28', '14:35', 'ABCDE1', 'FM 802 PVG']);
  assert.deepEqual([first.provider, first.legIndex, first.legCount, first.legs.length], ['Trip.com', 1, 2, 1]);
  assert.deepEqual(pick(first.legs[0]), ['flight', 'FM 9543', 'PVG', 'TFU', '2027-09-28', '16:40', '2027-09-28', '20:05', 'FGHIJ2', 'FM 9543 TFU']);
});

test('a labelled flight is not read as an itinerary', () => {
  const draft = readConfirmation('Flight: BA 2584\nLHR → VCE\nDeparture: 2027-01-23 06:10\nArrival: 2027-01-23 09:05', 'EUR');
  assert.deepEqual([draft.number, draft.from, draft.to, draft.legs], ['BA 2584', 'LHR', 'VCE', undefined]);
});

// Laid out like Ryanair's itinerary email (names, codes and card made up).
const ryanair = `From: Ryanair <donotreply@ryanair.com>
Subject: Travel Itinerary
myRyanair
Destination::
Copenhagen
Reservation:
AB12CD
Your flight information
Flight out icon\t
To Copenhagen FR2618
London (Stansted) - Copenhagen
Fri, 17 Jul 26
Departure time - 06:20
Arrival time - 09:05
(STN) - (CPH)

Passenger(s):
Ms ALEX TRAVELER
●\tFlight out:\tFR2618\t
Receipt:
Total price of your trip purchased via ApplePay Amex ending in: 0000\t203.46 GBP
Check in now
Manage Booking`;

test('an airline itinerary with a bullet label, a short year and a hyphen route', () => {
  const draft = readConfirmation(ryanair, 'EUR', { start: '2026-07-15', end: '2026-07-25' });
  assert.deepEqual([draft.kind, draft.category, draft.number, draft.from, draft.to, draft.title],
    ['flight', 'transport', 'FR 2618', 'STN', 'CPH', 'FR 2618 CPH']);
  assert.deepEqual([draft.date, draft.startTime, draft.endDate, draft.endTime], ['2026-07-17', '06:20', '2026-07-17', '09:05']);
  assert.deepEqual([draft.provider, draft.reference, draft.foreignPrice], ['Ryanair', 'AB12CD', 'GBP 203.46']);
});

test('"Check in now" is a button, not a hotel check-in', () => {
  assert.notEqual(readConfirmation('Flight: BA 2584\nLHR → VCE\nDate: 2027-01-23\nCheck in now', 'EUR').category, 'stay');
  assert.equal(readConfirmation('Check-in: 23 January 2027\nCheck-out: 25 January 2027', 'EUR').category, 'stay');
});

test('a short year reads only after a month name', () => {
  assert.equal(readConfirmation('Flight: BA 2584\nLHR → VCE\nDate: Fri, 17 Jul 26', 'EUR').date, '2026-07-17');
  assert.equal(readConfirmation('Flight: BA 2584\nLHR → VCE\nDate: 17/07/26', 'EUR').date, '');
});
