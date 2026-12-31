import { minorUnits } from './model.js';
import { AIRPORT_ZONES, airportIn } from './airports.js';
import { journeyTitle } from './travelers.js';

const monthNames = 'January February March April May June July August September October November December'.split(' ');

// A label, then its value after a colon (on the same line or the next), a gap or a line break. A list bullet before
// the label is fine ("● Flight out: FR2618"). With `strict`, a single space is not enough, so a common word that
// starts a sentence ("hotel directly with…") is not read as a label.
function fields(text, names, { strict = false, blankLines = false } = {}) {
  const gap = strict ? '\\t[ \\t]*| {2,}' : '[ \\t]+';
  const afterColon = blankLines ? '(?:\\n[ \\t]*)*' : '(?:\\n[ \\t]*)?';
  const pattern = new RegExp('^[ \\t]*(?:[•●·▪][ \\t]*)?(?:' + names + ')(?:[ \\t]*[:：][ \\t]*' + afterColon + '|' + gap + '|(?:[ \\t]*\\n)+[ \\t]*)([^\\s][^\\n]*)', 'gim');
  return [...text.matchAll(pattern)].map(match => match[1].trim());
}
const field = (text, names, options) => fields(text, names, options)[0] ?? '';

// The first clock time in a value, as 'HH:MM': "from 15:00", "3:00 PM", "9 am", "2027-01-23T15:00:00". Colons only, so
// 12.05.2027 is not a time; a time starts after a non-digit (the T of an ISO date counts), and seconds are ignored.
function parseTime(value) {
  const match = value.match(/(?<![\d:])(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\b)?/i) ?? value.match(/(?<![\d:])(\d{1,2})()\s*([ap])\.?m\b/i);
  if (!match) return '';
  const [, hour, minute, meridiem] = match;
  let h = Number(hour);
  const m = Number(minute || 0);
  if (meridiem) {
    if (h < 1 || h > 12) return '';
    h = h % 12 + (meridiem.toLowerCase() === 'p' ? 12 : 0);
  }
  return h < 24 && m < 60 ? String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') : '';
}

// First label in `names` (tried in order) whose value holds a time.
function firstTime(text, names) {
  for (const name of names) {
    for (const value of fields(text, name)) {
      const time = parseTime(value);
      if (time) return time;
    }
  }
  return '';
}

// A flight, train or ferry number after its label: "BA 2584", "ba2584" or a bare "9547". Upper-cased, one space.
// Not a time or date ("at 10:30", "2027-01-23"), and not an English word read as a carrier prefix ("at 10").
// `bare` labels may give a number without a carrier prefix; for flights only "Flight number" / "Flight no." does.
const notPrefix = /^(?:AT|ON|TO|IN|NO)$/i;
function serviceNumber(text, labels, bare = labels) {
  const read = (names, allowBare) => {
    for (const value of fields(text, names)) {
      const match = value.match(/^(?:([A-Z]{2,3}|[A-Z]\d|\d[A-Z])[ ]?)?(\d{1,5})\b(?![:\-./]?\d)/i);
      if (!match || (match[1] && notPrefix.test(match[1])) || (!match[1] && !allowBare)) continue;
      return (match[1] ? match[1].toUpperCase() + ' ' : '') + match[2];
    }
    return '';
  };
  return read(labels, labels === bare) || (bare !== labels ? read(bare, true) : '');
}

// A place after the first label in `names` that has one, skipping the email's own header: the From:/To: lines with an
// address ("noreply@…", "Name <…>"), and any From:/To: line above the Subject: line ("To: Yuyao Song").
function place(text, names) {
  const subject = text.match(/^[ \t]*(?:subject|主题)[ \t]*[:：][^\n]*$/im);
  const body = subject ? text.slice(subject.index + subject[0].length) : text;
  for (const name of names) {
    const source = /^(?:from|to)\b/.test(name) ? body : text;
    const value = fields(source, name, { strict: true }).find(item => !/[@<]/.test(item));
    if (value) return value;
  }
  return '';
}

// A car rental's place and street address under its Pick-up or Drop-off heading, read from the lines after the date:
// "Pick-up / Saturday, 23 January 2027 13:00 / Orio Al Serio International Airport / Via Aldo Moro 9-11, Bergamo".
// The block ends at the next heading in `stop`. Lines that are a date, a time or a link don't count.
function rentalPlace(text, label, stop) {
  const start = text.match(new RegExp('^[ \\t]*(?:' + label + ')\\b[ \\t]*(?:[:：][ \\t]*)?(?=[\\t\\n]|$)', 'im'));
  if (!start) return { place: '', address: '' };
  const rest = text.slice(start.index + start[0].length);
  const end = rest.search(new RegExp('^[ \\t]*(?:' + stop + ')\\b', 'im'));
  const lines = (end < 0 ? rest.slice(0, 600) : rest.slice(0, end)).split(/[\t\n]+/).map(line => line.trim()).filter(Boolean);
  const dated = lines.findIndex(line => parseDate(line));
  const after = lines.slice(dated + 1).filter(line => !parseDate(line) && !/^\d{1,2}[:.]\d{2}\b/.test(line) && !/[@<]|https?:/i.test(line)).slice(0, 2);
  if (dated < 0 || !after.length) return { place: '', address: '' };
  const looksLikeAddress = line => /\d/.test(line) && /,/.test(line);
  const [place, address] = looksLikeAddress(after[0]) ? ['', after[0]] : [after[0], after[1] && looksLikeAddress(after[1]) ? after[1] : ''];
  return { place: place.length <= 80 ? place : '', address: address.slice(0, 250) };
}

// The rental company itself, not the site it was booked on: a "Supplier" or "Rental company" line, else the subject's
// "car rental with Record+Go at …". A plus joining words reads as a space ("Record+Go" is Record Go).
function rentalCompany(text, subject) {
  const named = field(text, 'supplier|rental company|car rental company|car hire company|provided by|租车公司', { strict: true })
    || subject.match(/\bcar (?:rental|hire) with[ \t]+(.+?)(?:[ \t]+at[ \t]+.+?)?(?:[ \t]+is confirmed)?[ \t]*[.!]?$/i)?.[1]
    || text.match(/\bcar (?:rental|hire) with[ \t]+(.+?)[ \t]+(?:at|is confirmed)\b/i)?.[1] || '';
  return named.replace(/(\w)\+(\w)/g, '$1 $2').trim().slice(0, 120);
}

// Flights laid out as an itinerary, as Trip.com and many airlines send them: no labels, one value per line.
//   12:20 / Taipei Songshan AirportT1 / Shanghai Airlines   FM802 / 2 hr 15 mins / 14:35 / Sep 28, 2023 / Shanghai Pudong…
// Each line that ends in a flight number is one flight. Its departure airport and time are the lines just above it,
// and its arrival time, date and airport the lines just below. A flight's date is the nearest full date above its
// departure time (the trip's date line, or the previous flight's landing date). Returns only complete flights.
const clockLine = /^\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?$/i;
function itineraryFlights(text) {
  const lines = text.split('\n').map(line => line.replace(/\t/g, ' ').trim()).filter(Boolean);
  const flights = [];
  lines.forEach((line, index) => {
    const match = line.match(/(?:^|\s)([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})$/);
    if (!match || notPrefix.test(match[1]) || clockLine.test(line)) return;
    const above = lines.slice(Math.max(0, index - 4), index);
    const departIndex = above.findLastIndex(item => airportIn(item));
    if (departIndex < 0) return;
    const timeIndex = above.slice(0, departIndex).findLastIndex(item => clockLine.test(item));
    const below = lines.slice(index + 1, index + 7);
    const landIndex = below.findIndex(item => clockLine.test(item));
    const arriveIndex = below.findIndex((item, at) => at > landIndex && airportIn(item));
    if (timeIndex < 0 || landIndex < 0 || arriveIndex < 0) return;
    const departLine = index - above.length + timeIndex;
    const date = lines.slice(0, departLine).map(item => parseDate(item)).findLast(Boolean) ?? '';
    const endDate = below.slice(landIndex + 1, arriveIndex).map(item => parseDate(item)).find(Boolean) ?? '';
    flights.push({ number: match[1] + ' ' + match[2], from: airportIn(above[departIndex]), to: airportIn(below[arriveIndex]),
      date, startTime: parseTime(above[timeIndex]), endDate, endTime: parseTime(below[landIndex]) });
  });
  return flights.filter(flight => flight.date && flight.from !== flight.to);
}

// While reading one confirmation: the trip's dates, used to settle 05/06/2027-style dates.
let tripWindow = null;
const inWindow = iso => Boolean(tripWindow && iso >= tripWindow.start && iso <= tripWindow.end);

export function parseDate(value) {
  let iso = value.match(/^\d{4}-\d{2}-\d{2}(?=T\d|\b)/)?.[0];
  // 12.05.2027 is day-first wherever it is used. 12/05/2027 is read only when one part can't be a month.
  const numeric = !iso && value.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?,?\s+/i, '').match(/^(\d{1,2})([./])(\d{1,2})\2(\d{4})\b/);
  if (numeric) {
    const [, a, separator, b, year] = numeric;
    const toIso = (day, month) => year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
    // Both readings possible: keep the one inside the trip, if exactly one is.
    const fitting = [[a, b], [b, a]].filter(([day, month]) => inWindow(toIso(day, month)));
    const [day, month] = separator === '.' || Number(a) > 12 ? [a, b] : Number(b) > 12 ? [b, a] : fitting.length === 1 ? fitting[0] : [];
    if (!day) return '';
    iso = toIso(day, month);
  }
  if (!iso) {
    const date = value.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+/i, '');
    // A two-digit year only after a month name ("Fri, 17 Jul 26" is 2026); numeric dates still need four digits.
    const monthFirst = date.match(/^([a-z]+)\s+(\d{1,2}),?\s+(\d{4}|\d{2})\b(?![:.]\d)/i);
    const dayFirst = date.match(/^(\d{1,2})\s+([a-z]+),?\s+(\d{4}|\d{2})\b(?![:.]\d)/i);
    if (!monthFirst && !dayFirst) return '';
    const [name, day, shortYear] = monthFirst ? monthFirst.slice(1) : [dayFirst[2], dayFirst[1], dayFirst[3]];
    const year = shortYear.length === 2 ? '20' + shortYear : shortYear;
    const month = monthNames.findIndex(full => [full, full.slice(0, 3)].some(value => value.toLowerCase() === name.toLowerCase())) + 1;
    if (!month) return '';
    iso = year + '-' + String(month).padStart(2, '0') + '-' + day.padStart(2, '0');
  }
  const parsed = new Date(iso);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === iso ? iso : '';
}

function shiftDate(value, days) {
  if (!value || !days) return '';
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function inTripWindow(booking, trip) {
  const first = booking.date || booking.endDate;
  const last = booking.endDate || booking.date;
  return Boolean(first && first <= trip.end && last >= trip.start);
}

// Who sent a confirmation from an official site: the From line's display name, else its domain ("Example Rail").
function sender(text) {
  const from = field(text, 'from|发件人');
  if (!from) return '';
  const name = from.match(/^"?([^"<@]+?)"?\s*</)?.[1].trim();
  if (name && !/^(?:no-?reply|info|bookings?|reservations?|tickets?)$/i.test(name)) return name.slice(0, 120);
  const domain = from.match(/@([a-z0-9.-]+)/i)?.[1].toLowerCase().split('.').filter(part => !/^(?:mail|email|e|info|noreply|no-reply|booking|bookings|reservations?|tickets?|notifications?|news)$/.test(part));
  const brand = domain?.length >= 2 ? domain.at(-2) : '';
  return brand ? brand[0].toUpperCase() + brand.slice(1) : '';
}

// First label in `names` (tried in order) whose value starts with a date we can read.
function firstDate(text, names) {
  for (const name of names) {
    const value = parseDate(field(text, name));
    if (value) return value;
  }
  return '';
}

const symbols = { '€': 'EUR', '£': 'GBP' };
const dollarCurrencies = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD']);

export function priceFields(price, currency) {
  // "EUR 420", "420 EUR", "€420.00", "420,00 €". A $ amount counts only when the trip itself uses dollars.
  const symbolic = price.replace(/^([€£$])\s*(.+)$|^(.+?)\s*([€£$])$/, (_, before, amountA, amountB, after) => {
    const symbol = before ?? after;
    const code = symbols[symbol] ?? (symbol === '$' && dollarCurrencies.has(currency) ? currency : '');
    return code ? code + ' ' + (amountA ?? amountB) : _;
  });
  const decimal = value => /^\d{1,3}(?:\.\d{3})*,\d{2}$/.test(value) ? value.replaceAll('.', '').replace(',', '.') : value;
  // The amount alone, or (upper-case code only) at the end of a sentence: "… card ending in: 0000  203.46 GBP".
  const codeFirst = symbolic.match(/^([A-Z]{3})\s*([\d.,]+)$/i);
  const codeLast = symbolic.match(/^([\d.,]+)\s*([A-Z]{3})$/i) ?? symbolic.match(/(?:^|\s)(\d[\d.,]*\.\d{2})\s*([A-Z]{3})$/);
  const priceCurrency = (codeFirst?.[1] ?? codeLast?.[2])?.toUpperCase();
  const priceAmount = decimal(codeFirst?.[2] ?? codeLast?.[1] ?? '');
  let cost = null;
  let foreignPrice = '';
  if (priceCurrency && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(priceAmount)) {
    if (priceCurrency === currency) {
      try { cost = minorUnits(priceAmount.replaceAll(',', ''), currency); } catch {}
    } else {
      foreignPrice = priceCurrency + ' ' + priceAmount;
    }
  }
  return { cost, foreignPrice };
}

// Works for confirmations from booking sites and from official sites (hotels, railways, museums, airlines). The
// provider is a hint only; everything is reviewed before saving. `trip` ({ start, end }) settles ambiguous dates.
export function readConfirmation(text, currency, trip = null) {
  tripWindow = trip?.start && trip?.end ? { start: trip.start, end: trip.end } : null;
  try { return read(text, currency); } finally { tripWindow = null; }
}

function read(text, currency) {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/&(?:#x20|#32|nbsp);/gi, ' ').replace(/&(?:#x9|#9);/gi, '\t').replace(/\\[ \t]*$/gm, '').replace(/[^\S\n\t]/g, ' ');
  const provider = normalized.match(/\bbooking\.com\b/i) ? 'Booking.com' : normalized.match(/\btrip\.com\b/i) ? 'Trip.com' : sender(normalized);
  // Gmail can include a summary and previews of older messages above a complete reservation.
  const sections = provider === 'Booking.com' ? [...normalized.matchAll(/^\s*Reservation details[ \t]*$/gim)] : [];
  const detailsStart = sections.at(-1)?.index;
  const details = detailsStart == null ? normalized : normalized.slice(detailsStart);
  const header = detailsStart == null ? '' : normalized.slice(0, detailsStart);
  // A check-in counts only with a date or time after it, so an airline's "Check in now" button isn't a hotel stay.
  const dated = names => fields(details, names).find(value => parseDate(value) || parseTime(value)) ?? '';
  const checkIn = dated('check[ -]?in(?: date)?|入住日期');
  const checkOut = dated('check[ -]?out(?: date)?|退房日期');
  const stay = detailsStart != null || Boolean(checkIn || checkOut) || /hotel name|property name|酒店名称|arrival date|nights?\b.*\broom\b/i.test(details);
  const pickup = parseDate(field(normalized, 'pick[ -]?up(?: date)?|取车日期'));
  const dropoff = parseDate(field(normalized, 'drop[ -]?off(?: date)?|return date|还车日期'));
  const subject = field(normalized, 'subject|主题');
  const rental = Boolean(pickup || dropoff) || /\bcar (?:rental|hire)\b/i.test(subject);
  const transport = /flight number|train number|航班号|车次|\b(?:flight|train|ferry|coach|bus)\b|\bPNR\b|departure station|boarding|carriage|seat \d/i.test(details);
  // Two IATA codes around an arrow or dash: "LHR → VCE", "London Heathrow (LHR) → Venice (VCE)".
  const found = details.match(/\b([A-Z]{3})\b\)?[ \t]*(?:→|->|–|—)[ \t]*[^\n(]*?\(?\b([A-Z]{3})\b/) ?? details.match(/\(([A-Z]{3})\)[^\n(→]*?(?:→|->|–|—)[^\n(]*?\(([A-Z]{3})\)/)
    ?? details.match(/\(([A-Z]{3})\)[ \t]*-[ \t]*\(([A-Z]{3})\)/);
  // Only real airports count, so "Open TUE – SUN" or "USD – EUR" is not a route.
  const route = found && found[1] in AIRPORT_ZONES && found[2] in AIRPORT_ZONES ? found : null;
  // A bare word counts only as a label ("Flight:", "Flight number", "Flight BA 2584"), not a passing mention.
  const labelled = word => new RegExp(`\\b${word}[ \\t]+(?:number|no\\.?)\\b|\\b${word}[ \\t]*[:：]|\\b${word}[ \\t]+[A-Z0-9]{2}[ ]?\\d{1,4}\\b`, 'i').test(details);
  const numbers = {
    flight: serviceNumber(details, 'flight(?: number| no\\.?| out| back| in)?|outbound flight|return flight|航班号', 'flight (?:number|no\\.?)|航班号'),
    train: serviceNumber(details, 'train(?: number| no\\.?)?|车次'),
    ferry: serviceNumber(details, 'ferry(?: number| no\\.?)?')
  };
  const kind = rental ? 'car_rental' : stay ? '' : numbers.flight ? 'flight' : numbers.train ? 'train' : numbers.ferry ? 'ferry'
    : labelled('flight') || /航班/.test(details) ? 'flight' : labelled('train') || /\bcarriage\b|车次/i.test(details) ? 'train' : labelled('ferry') ? 'ferry' : route ? 'flight' : '';
  const journey = ['flight', 'train', 'ferry'].includes(kind);
  const attraction = /attraction name|景点名称|\b(?:museum|admission|entry|entrance|exhibition|guided tour|tour|gallery|tickets?|visit)\b/i.test(details);
  const referenceLabels = 'booking (?:number|reference|code|id|no\\.?)|confirmation(?: number| code| no\\.?| #)?|reservation (?:number|code|id|no\\.?)|reservation(?=[ \\t]*[:：])|order (?:number|id|no\\.?)|ticket (?:number|code)|' +
    'PNR|record locator|booking ref(?:erence)?|reference(?: number| code)?|订单编号|订单号|预订编号|确认编号';
  const bookingHeaders = [...header.matchAll(/\bBooking\.com[ \t]+Confirmation[ \t]*[:：][ \t]*([a-z0-9-]+)/gi)];
  const reference = (bookingHeaders.at(-1)?.[1] || field(details, referenceLabels) || field(header, referenceLabels))
    .match(/^[A-Z0-9][A-Z0-9-]{3,39}(?![A-Z0-9-])/i)?.[0] ?? '';
  const title = rental ? 'Car Rental' : (field(details, 'hotel name|property name|accommodation name|attraction name|ticket type|酒店名称|住宿名称|景点名称')
    || field(details, 'hotel|property|venue|museum|event|experience|activity|tour|product', { strict: true }))
    || normalized.match(/\byour (?:booking|reservation) (?:is confirmed )?at[ \t]+([^\n]+)/i)?.[1].trim()
    || subject
    || normalized.split('\n').map(line => line.trim()).find(line => line && !/^(?:from|to|date|sent)\s*[:：]/i.test(line)) || '';
  const nights = Number(field(details, 'your reservation').match(/^(\d{1,3})\s+nights?\b/i)?.[1]) || 0;
  const checkoutDate = parseDate(checkOut);
  const date = rental ? pickup : parseDate(checkIn) || firstDate(details, [...journey ? ['departs?(?: date)?', 'departure(?: date)?', 'outbound'] : [], 'arrival(?: date)?', 'departure date', 'departure', 'outbound', 'visit date', 'date of visit',
    'event date', 'travel date', 'reservation date', 'date and time', 'date', '出发日期', '游览日期', '日期']) || shiftDate(checkoutDate, -nights)
    // A flight's date can stand on its own line under the route ("Fri, 17 Jul 26"), with no label.
    || (journey ? details.split('\n').map(line => line.trim()).map(line => /^(?:[a-z]{3},?\s+)?\d{1,2}\s+[a-z]{3,9},?\s+\d{2,4}$|^(?:[a-z]{3},?\s+)?[a-z]{3,9}\s+\d{1,2},?\s+\d{4}$/i.test(line) ? parseDate(line) : '').find(Boolean) ?? '' : '');
  // Hotels' own sites often say Arrival / Departure instead of check-in / check-out.
  const leaving = stay && !checkoutDate ? firstDate(details, ['departure(?: date)?']) : '';
  const endDate = rental ? dropoff : checkoutDate || (leaving !== date ? leaving : '') || (stay ? shiftDate(date, nights) : '');
  const arrives = journey ? firstDate(details, ['arriv(?:es|al|e)(?: date)?']) : '';
  const startTime = rental ? parseTime(field(normalized, 'pick[ -]?up(?: date)?|取车日期')) || firstTime(normalized, ['pick[ -]?up time'])
    : stay ? parseTime(checkIn) || firstTime(details, ['check[ -]?in time', 'arrival time'])
    : firstTime(details, ['depart(?:s|ure)?(?: time| date)?|outbound', 'visit date', 'date of visit', 'event date', 'travel date', 'reservation date', 'date and time', 'date']);
  const endTime = rental ? parseTime(field(normalized, 'drop[ -]?off(?: date)?|return date|还车日期')) || firstTime(normalized, ['drop[ -]?off time', 'return time'])
    : stay ? parseTime(checkOut) || firstTime(details, ['check[ -]?out time', 'departure time'])
    : journey ? firstTime(details, ['arriv(?:es|al|e)(?: time| date)?']) : '';
  const airport = value => value.match(/\(([A-Z]{3})\)/)?.[1] ?? value.match(/^[A-Za-z]{3}$/)?.[0].toUpperCase() ?? '';
  const from = !journey ? '' : kind === 'flight' ? route?.[1] ?? airport(place(details, ['departure airport|origin', 'from']))
    : place(details, ['departure station|origin|出发站', 'from']);
  const to = !journey ? '' : kind === 'flight' ? route?.[2] ?? airport(place(details, ['arrival airport|destination', 'to']))
    : place(details, ['arrival station|destination|到达站', 'to']);
  const number = journey ? numbers[kind] : '';
  const price = field(details, 'total(?: price| cost| paid| amount)?|grand total|总价|总金额', { blankLines: true });
  const { cost, foreignPrice } = priceFields(price, currency);

  // A same-day journey with a landing time ends on its start day, so the band shows when it lands.
  const journeyEnd = arrives || (endTime ? date : '');
  const finalEnd = journey ? journeyEnd : endDate;
  const draft = { provider, title: (journey && journeyTitle({ number, to }) || title).slice(0, 120), reference, date, endDate: finalEnd && finalEnd >= date ? finalEnd : '', cost, foreignPrice,
    category: rental ? 'transport' : stay ? 'stay' : transport || journey ? 'transport' : attraction ? 'attraction' : undefined,
    kind, number, from, to, startTime, endTime };
  // An itinerary of flights becomes one draft per flight: the first, with the rest in `legs` for the editor to open
  // after each save. Each flight gets its own airline reference when the email lists one per flight.
  const flights = rental || stay ? [] : itineraryFlights(normalized);
  if (flights.length) {
    const references = fields(normalized, 'airline booking reference|airline reference|airline PNR|航空公司预订编号')
      .map(value => value.match(/^[A-Z0-9]{5,8}\b/i)?.[0].toUpperCase()).filter(Boolean);
    const legs = flights.map((flight, index) => ({ ...draft, ...flight, kind: 'flight', category: 'transport',
      title: journeyTitle(flight), reference: references.length === flights.length ? references[index] : reference,
      endDate: flight.endDate || (flight.endTime ? flight.date : ''), legIndex: index + 1, legCount: flights.length }));
    return { ...legs[0], legs: legs.slice(1) };
  }
  if (!rental) {
    if (journey) return draft;
    // A stay, table or ticket keeps its street address ("Location  15 Eisackstraße, 39040 Varna, Italy") and the
    // place's phone number, which the editor puts in the notes. Only values that look like one count.
    const address = fields(details, 'location|address|property address|hotel address|venue address|地址|酒店地址', { strict: true })
      .find(value => /\d/.test(value) && /,/.test(value) && !/[@<]|https?:/i.test(value) && value.length <= 250) ?? '';
    const phone = fields(details, 'phone(?: number)?|telephone|tel\\.?|电话', { strict: true })
      .map(value => value.trim()).find(value => /^\+?[\d ()\-.]{6,24}$/.test(value) && (value.match(/\d/g) ?? []).length >= 6) ?? '';
    return { ...draft, ...(address ? { address } : {}), ...(phone ? { phone } : {}) };
  }
  // A rental keeps the company as its provider, its pick-up and return places, and the street addresses (the car
  // form has no address field, so the editor puts them in the notes along with the site it was booked through).
  const company = rentalCompany(normalized, subject);
  const pickUp = rentalPlace(normalized, 'pick[ -]?up(?: date| location| details)?|取车(?:日期|地点)?', 'drop[ -]?off|return|还车');
  const dropOff = rentalPlace(normalized, 'drop[ -]?off(?: date| location| details)?|return (?:date|location|details)|还车(?:日期|地点)?',
    'main driver|driver details|car details|your car|price|payment|total|important|need help|manage|extras|insurance|cancellation|主驾驶|价格');
  return { ...draft, provider: company || provider, bookedVia: company && provider !== company ? provider : '',
    from: pickUp.place, to: dropOff.place, pickUpAddress: pickUp.address, returnAddress: dropOff.address };
}
