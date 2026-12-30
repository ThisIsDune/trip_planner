import { minorUnits } from './model.js';

const monthNames = 'January February March April May June July August September October November December'.split(' ');

// A label, then its value after a colon, a gap or a line break. With `strict`, a single space is not enough, so a
// common word that starts a sentence ("hotel directly with…") is not read as a label.
function field(text, names, { strict = false } = {}) {
  const gap = strict ? '\\t[ \\t]*| {2,}' : '[ \\t]+';
  const pattern = new RegExp('^[ \\t]*(?:' + names + ')(?:[ \\t]*[:：][ \\t]*|' + gap + '|(?:[ \\t]*\\n)+[ \\t]*)([^\\s][^\\n]*)', 'im');
  return text.match(pattern)?.[1].trim() ?? '';
}

// While reading one confirmation: the trip's dates, used to settle 05/06/2027-style dates.
let tripWindow = null;
const inWindow = iso => Boolean(tripWindow && iso >= tripWindow.start && iso <= tripWindow.end);

function parseDate(value) {
  let iso = value.match(/^\d{4}-\d{2}-\d{2}\b/)?.[0];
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
    const monthFirst = date.match(/^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/i);
    const dayFirst = date.match(/^(\d{1,2})\s+([a-z]+),?\s+(\d{4})\b/i);
    if (!monthFirst && !dayFirst) return '';
    const [name, day, year] = monthFirst ? monthFirst.slice(1) : [dayFirst[2], dayFirst[1], dayFirst[3]];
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
  const checkIn = field(details, 'check[ -]?in(?: date)?|入住日期');
  const checkOut = field(details, 'check[ -]?out(?: date)?|退房日期');
  const stay = detailsStart != null || Boolean(checkIn || checkOut) || /hotel name|property name|酒店名称|arrival date|nights?\b.*\broom\b/i.test(details);
  const pickup = parseDate(field(normalized, 'pick[ -]?up(?: date)?|取车日期'));
  const dropoff = parseDate(field(normalized, 'drop[ -]?off(?: date)?|return date|还车日期'));
  const subject = field(normalized, 'subject|主题');
  const rental = Boolean(pickup || dropoff) || /\bcar (?:rental|hire)\b/i.test(subject);
  const transport = /flight number|train number|航班号|车次|\b(?:flight|train|ferry|coach|bus)\b|\bPNR\b|departure station|boarding|carriage|seat \d/i.test(details);
  const attraction = /attraction name|景点名称|\b(?:museum|admission|entry|entrance|exhibition|guided tour|tour|gallery|tickets?|visit)\b/i.test(details);
  const referenceLabels = 'booking (?:number|reference|code|id|no\\.?)|confirmation(?: number| code| no\\.?| #)?|reservation (?:number|code|id|no\\.?)|order (?:number|id|no\\.?)|ticket (?:number|code)|' +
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
  const date = rental ? pickup : parseDate(checkIn) || firstDate(details, ['arrival(?: date)?', 'departure date', 'departure', 'outbound', 'visit date', 'date of visit',
    'event date', 'travel date', 'reservation date', 'date and time', 'date', '出发日期', '游览日期', '日期']) || shiftDate(checkoutDate, -nights);
  // Hotels' own sites often say Arrival / Departure instead of check-in / check-out.
  const leaving = stay && !checkoutDate ? firstDate(details, ['departure(?: date)?']) : '';
  const endDate = rental ? dropoff : checkoutDate || (leaving !== date ? leaving : '') || (stay ? shiftDate(date, nights) : '');
  const price = field(details, 'total(?: price| cost| paid| amount)?|grand total|总价|总金额');
  // "EUR 420", "420 EUR", "€420.00", "420,00 €". A $ amount counts only when the trip itself uses dollars.
  const symbolic = price.replace(/^([€£$])\s*(.+)$|^(.+?)\s*([€£$])$/, (_, before, amountA, amountB, after) => {
    const symbol = before ?? after;
    const code = symbols[symbol] ?? (symbol === '$' && dollarCurrencies.has(currency) ? currency : '');
    return code ? code + ' ' + (amountA ?? amountB) : _;
  });
  const decimal = value => /^\d{1,3}(?:\.\d{3})*,\d{2}$/.test(value) ? value.replaceAll('.', '').replace(',', '.') : value;
  const codeFirst = symbolic.match(/^([A-Z]{3})\s*([\d.,]+)$/i);
  const codeLast = symbolic.match(/^([\d.,]+)\s*([A-Z]{3})$/i);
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

  return { provider, title: title.slice(0, 120), reference, date, endDate: endDate && endDate >= date ? endDate : '', cost, foreignPrice,
    category: rental ? 'transport' : stay ? 'stay' : transport ? 'transport' : attraction ? 'attraction' : undefined };
}
