import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSender } from '../email-senders.js';

function fixture(name) {
  const url = new URL(`./fixtures/emails/${name}.txt`, import.meta.url);
  const [from, subject, ...lines] = readFileSync(url, 'utf8').trim().split('\n');
  return { from: from.slice(6), subject: subject.slice(9), lines };
}

function readFixture(name, currency = 'EUR') {
  const { from, subject, lines } = fixture(name);
  return readSender(from, lines, subject, currency);
}

test('reads an Air Canada flight and its cash total', () => {
  assert.deepEqual(readFixture('aircanada'), {
    provider: 'Air Canada', reference: 'C3RTDX', kind: 'flight', number: 'AC 855', from: 'LHR', to: 'YYZ',
    date: '2026-03-16', startTime: '11:10', endDate: '2026-03-16', endTime: '15:20',
    foreignPrice: 'CAD 260.50', cost: null
  });
  assert.equal(readFixture('aircanada', 'CAD').cost, 26050);
});

test('reads a Vueling outbound and a return when provided', () => {
  const outbound = {
    number: 'VY 2016', from: 'BCN', to: 'GRX', date: '2022-10-11', startTime: '20:35',
    endDate: '2022-10-11', endTime: '22:10', reference: 'SEZ1SC'
  };
  assert.deepEqual(readFixture('vueling'), { provider: 'Vueling Airlines', legs: [outbound] });

  const { from, lines, subject } = fixture('vueling');
  lines.push('Return', '15 October 2022', 'GRX', 'BCN', '23:05h', '00:40h', 'VY2017');
  assert.deepEqual(readSender(from, lines, subject, 'EUR').legs, [outbound, {
    number: 'VY 2017', from: 'GRX', to: 'BCN', date: '2022-10-15', startTime: '23:05',
    endDate: '2022-10-16', endTime: '00:40', reference: 'SEZ1SC'
  }]);
});

test('reads a Trip.com itinerary across midnight and keeps its explicit arrival date', () => {
  assert.deepEqual(readFixture('tripcom-9863'), {
    provider: 'Trip.com', legs: [{
      number: 'AC 793', from: 'YYZ', to: 'LAX', date: '2023-09-22', startTime: '18:30',
      endDate: '2023-09-22', endTime: '20:55', reference: '4E32UJ'
    }, {
      number: 'BR 015', from: 'LAX', to: 'TPE', date: '2023-09-23', startTime: '00:50',
      endDate: '2023-09-24', endTime: '05:45', reference: '4E32UJ'
    }]
  });
});

test('leaves Vueling to the fallback when a named return cannot be read', () => {
  const { from, lines, subject } = fixture('vueling');
  lines.push('Return', '15 October 2022', 'GRX', 'BCN', '23:05h', 'VY2017');
  assert.equal(readSender(from, lines, subject, 'EUR'), null);
});

test('leaves Trip.com to the fallback when an earlier flight cannot be read', () => {
  const { from, lines, subject } = fixture('tripcom-9863');
  const firstArrival = lines.indexOf('Los Angeles International Airport');
  lines[firstArrival] = 'Unknown Airport';
  assert.equal(readSender(from, lines, subject, 'EUR'), null);
});

test('leaves Trip.com to the fallback when the next departure has no valid number', () => {
  const { from, lines, subject } = fixture('tripcom-9863');
  lines[lines.indexOf('BR015')] = 'Unavailable';
  assert.equal(readSender(from, lines, subject, 'EUR'), null);
});

test('reads a Trip.com itinerary with one reference per flight', () => {
  const itinerary = readFixture('tripcom-9937');
  assert.deepEqual(itinerary.legs, [{
    number: 'HU 7988', from: 'TPE', to: 'PEK', date: '2023-09-29', startTime: '13:15',
    endDate: '2023-09-29', endTime: '16:35', reference: 'MHBZMZ'
  }, {
    number: 'HU 7347', from: 'PEK', to: 'TFU', date: '2023-09-29', startTime: '19:55',
    endDate: '2023-09-29', endTime: '23:10', reference: 'MHBZMZ'
  }]);

  const { from, lines, subject } = fixture('tripcom-9937');
  lines[3] = 'SAMPLE';
  assert.deepEqual(readSender(from, lines, subject, 'EUR').legs.map(leg => leg.reference), ['MHBZMZ', 'SAMPLE']);
});

test('fills the Ryanair reference, arrival airport and charge', () => {
  const { reference, to, foreignPrice } = readFixture('ryanair');
  assert.deepEqual({ reference, to, foreignPrice }, { reference: 'Q1KJ7Z', to: 'CPH', foreignPrice: 'GBP 203.46' });
});

test('detects the Wizz check-in notice', () => {
  assert.deepEqual(readFixture('wizz-notice'), { notice: true });
});

test('returns null for unknown domains or templates', () => {
  assert.equal(readSender('a@example.test', ['x'], 'y', 'EUR'), null);
  const { lines, subject } = fixture('aircanada');
  assert.equal(readSender('Air Canada <one@aircanada.ca.example.test>', lines, subject, 'EUR'), null);
  assert.equal(readSender('"one@aircanada.ca" <one@example.test>', lines, subject, 'EUR'), null);
  assert.equal(readSender('one@aircanada.ca', ['x'], subject, 'EUR'), null);
  assert.equal(readSender('one@wizzair.com', ['x'], 'Other subject', 'EUR'), null);
});
