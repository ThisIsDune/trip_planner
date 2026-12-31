import { airportIn } from './airports.js';
import { parseDate, priceFields } from './import-booking.js';

const iata = /^[A-Z]{3}$/;
const referenceCode = /^[A-Z0-9]{5,8}$/i;
const flightNumber = /^([A-Z0-9]{2}) ?(\d{1,4})$/;
const timeLine = /^(\d{1,2}):([0-5]\d)h?$/i;

function clock(line) {
  const match = line?.match(timeLine);
  return match && Number(match[1]) < 24 ? match[1].padStart(2, '0') + ':' + match[2] : '';
}

function referencesAfter(lines, label) {
  return lines.flatMap((line, index) => {
    const next = lines[index + 1] ?? '';
    return label.test(line) && referenceCode.test(next) ? [next.toUpperCase()] : [];
  });
}

function nextDay(date) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

function readAirCanada(lines, subject, currency) {
  const [reference] = referencesAfter(lines, /^Booking reference:?$/i);
  const depart = lines.findIndex(line => /^Depart:?$/i.test(line));
  const [dateLine = '', , from = '', start, arrivalLine = ''] = lines.slice(depart + 1);
  const date = parseDate(dateLine.replaceAll(',', ''));
  const arrivalDate = parseDate(arrivalLine.replaceAll(',', ''));
  const [, to = '', end] = lines.slice(depart + (arrivalDate ? 6 : 5));
  const startTime = clock(start);
  const endTime = clock(end);
  const number = lines.find(line => /^AC ?\d{1,4}$/.test(line))?.replace(/^AC ?/, 'AC ');
  if (!reference || depart < 0 || !date || !iata.test(from) || !iata.test(to) || !startTime || !endTime || !number) return null;

  const total = lines.findIndex(line => /^GRAND TOTAL:?$/i.test(line));
  const price = total < 0 ? '' : lines.slice(total + 1).find(line => /^CA\s*\$\s*\d/i.test(line)) ?? '';
  return { provider: 'Air Canada', reference, kind: 'flight', number, from, to, date, startTime,
    endDate: arrivalDate || date, endTime, ...priceFields(price.replace(/^CA\s*\$\s*/i, 'CAD '), currency) };
}

function readVueling(lines) {
  const [reference] = referencesAfter(lines, /^Booking code:?$/i);
  if (!reference) return null;

  const headings = lines.flatMap((line, index) => /^(Outbound|Return):?$/i.test(line) ? [index] : []);
  const legs = [];
  for (const [index, heading] of headings.entries()) {
    const block = lines.slice(heading + 1, headings[index + 1]);
    const date = parseDate(block[0] ?? '');
    const [from, to] = block.filter(line => iata.test(line));
    const [startTime, endTime] = block.filter(line => /^\d{1,2}:\d{2}h$/i.test(line)).map(clock);
    const number = block.find(line => /^VY ?\d+$/.test(line))?.replace(/^VY ?/, 'VY ');
    if (!date || !from || !to || !startTime || !endTime || !number) return null;
    legs.push({ number, from, to, date, startTime, endDate: endTime < startTime ? nextDay(date) : date, endTime, reference });
  }
  return legs.length ? { provider: 'Vueling Airlines', legs } : null;
}

const durationToken = /^(?:\d+|hrs?|mins?|Transfer:)$/i;
const airport = line => iata.test(line) ? line : airportIn(line);

function readTripCom(lines) {
  const heading = lines.findIndex(line => /^Flight Info:?$/i.test(line));
  const date = parseDate(lines[heading + 1] ?? '');
  if (heading < 0 || !date) return null;

  const baggage = lines.findIndex((line, index) => index > heading && /^Baggage Allowance\b/i.test(line));
  const info = lines.slice(heading + 2, baggage < 0 ? undefined : baggage);
  const legs = [];
  for (let index = 0; index < info.length; index++) {
    const startTime = clock(info[index]);
    const match = info[index + 3]?.match(flightNumber);
    if (!startTime && !match) continue;
    const from = airport(info[index + 1] ?? '');
    // Two departure fields, such as "00:50" and "BR015", identify a leg even if the third is unreadable.
    if (!from && (!startTime || !match)) continue;
    if (!startTime || !match || !from) return null;

    let arrival = index + 4;
    while (arrival < info.length && info[arrival].split(/\s+/).every(token => durationToken.test(token))) arrival++;
    const endTime = clock(info[arrival]);
    const explicitEndDate = parseDate(info[arrival + 1] ?? '');
    const airportIndex = arrival + (explicitEndDate ? 2 : 1);
    const to = airport(info[airportIndex] ?? '');
    if (!endTime || !to || to === from) return null;

    const previous = legs.at(-1);
    // A connection at "00:50" after a "20:55" arrival starts on the next day.
    const departureDate = previous && startTime < previous.endTime ? nextDay(previous.endDate) : previous?.endDate ?? date;
    const endDate = explicitEndDate || departureDate;
    legs.push({ number: match[1] + ' ' + match[2], from, to, date: departureDate, startTime, endDate, endTime });
    index = airportIndex;
  }

  if (!legs.length) return null;
  const references = referencesAfter(lines, /^Airline Booking Reference:?$/i);
  return { provider: 'Trip.com', legs: legs.map((leg, index) => ({
    ...leg, reference: references.length === legs.length ? references[index] : references[0] ?? ''
  })) };
}

function readRyanair(lines, subject, currency) {
  const [reference] = referencesAfter(lines, /^Reservation:$/i);
  if (!reference) return null;

  const airports = lines.map(line => line.match(/\(([A-Z]{3})\)/)?.[1]).filter(Boolean);
  const [, to] = airports;
  const total = lines.findIndex(line => /^Total price of your trip:?$/i.test(line));
  const price = total < 0 ? '' : lines.slice(total + 1).find(line => /^\d+\.\d{2} [A-Z]{3}$/.test(line)) ?? '';
  if (!to && !price) return null;
  return { provider: 'Ryanair', reference, ...(to && { to }), ...priceFields(price, currency) };
}

const readers = [
  { domain: /(?:^|\.)aircanada\.ca$/i, read: readAirCanada },
  { domain: /(?:^|\.)vueling\.com$/i, read: readVueling },
  { domain: /(?:^|\.)trip\.com$/i, read: readTripCom },
  { domain: /(?:^|\.)ryanair\.com$/i, read: readRyanair },
  { domain: /(?:^|\.)wizzair\.com$/i, read: (lines, subject) => /^Check-in contact$/i.test(subject.trim()) ? { notice: true } : null }
];

export function readSender(from, lines, subject, currency) {
  const address = from.match(/<([^<>]+)>\s*$/)?.[1] ?? from.trim();
  const domain = address.match(/^[^\s<>@]+@([a-z0-9.-]+)$/i)?.[1];
  const reader = domain && readers.find(entry => entry.domain.test(domain));
  return reader ? reader.read(lines.map(line => line.trim()).filter(Boolean), subject, currency) : null;
}
