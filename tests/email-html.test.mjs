import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlLines, jsonLd, microdata } from '../email-html.js';

test('htmlLines splits cells and skips head and style', () => {
  const html = '<html><head><title>X</title><style>a{}</style></head><body><table><tr><td>BCN</td><td>GRX</td></tr></table><p>20:35h<br>VY2016</p></body></html>';
  assert.deepEqual(htmlLines(html), ['BCN', 'GRX', '20:35h', 'VY2016']);
});

test('drops invisible preheader characters', () => {
  assert.deepEqual(htmlLines('<div>&#8204;&nbsp;\u200c \u200c</div><div>Booking&nbsp;code</div><div>SEZ1SC</div>'), ['Booking code', 'SEZ1SC']);
});

test('decodes entities', () => {
  assert.deepEqual(htmlLines('<p>Caf&eacute; &amp; Bar &#8211; &#x2192;</p>'), ['Café & Bar – →']);
});

test('jsonLd reads BusReservation blocks and skips broken ones', () => {
  const html = '<script type="application/ld+json">[{"@type":"BusReservation","reservationNumber":"1"}]</script>'
    + '<script type="application/ld+json">{oops</script>';
  assert.deepEqual(jsonLd(html), [{ '@type': 'BusReservation', reservationNumber: '1' }]);
});

test('jsonLd skips scripts in comments', () => {
  const html = '<!-- <script type="application/ld+json">{"@type":"BusReservation"}</script> -->';
  assert.deepEqual(jsonLd(html), []);
});

test('jsonLd requires an actual JSON-LD type attribute', () => {
  const html = '<script data-type="application/ld+json">{"@type":"BusReservation"}</script>'
    + '<script type="application/ld+json-other">{"@type":"BusReservation"}</script>';
  assert.deepEqual(jsonLd(html), []);
});

test('microdata nests items like JSON-LD', () => {
  const html = `<div itemscope itemtype="http://schema.org/FlightReservation">
    <meta itemprop="reservationNumber" content="Q1KJ7Z">
    <div itemprop="reservationFor" itemscope itemtype="http://schema.org/Flight">
      <meta itemprop="flightNumber" content="2618">
      <div itemprop="airline" itemscope itemtype="http://schema.org/Airline"><meta itemprop="iataCode" content="FR"></div>
      <div itemprop="departureAirport" itemscope itemtype="http://schema.org/Airport"><meta itemprop="iataCode" content="STN"></div>
      <meta itemprop="departureTime" content="2026-07-17T06:20:00">
      <div itemprop="arrivalAirport" itemscope itemtype="http://schema.org/Airport"><meta itemprop="iataCode" content=""></div>
    </div>
  </div>`;
  const result = microdata(html);
  assert.equal(result[0]['@type'], 'FlightReservation');
  assert.equal(result[0].reservationNumber, 'Q1KJ7Z');
  assert.equal(result[0].reservationFor.flightNumber, '2618');
  assert.equal(result[0].reservationFor.airline.iataCode, 'FR');
  assert.equal(result[0].reservationFor.departureTime, '2026-07-17T06:20:00');
  assert.equal(result[0].reservationFor.departureAirport.iataCode, 'STN');
  assert.equal(result[0].reservationFor.arrivalAirport.iataCode, '');
});
