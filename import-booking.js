import { minorUnits } from './model.js';

const monthNames = 'January February March April May June July August September October November December'.split(' ');

function field(text, names) {
  const pattern = new RegExp('^[ \\t]*(?:' + names + ')(?:[ \\t]*[:：][ \\t]*|[ \\t]+|(?:[ \\t]*\\n)+[ \\t]*)([^\\s][^\\n]*)', 'im');
  return text.match(pattern)?.[1].trim() ?? '';
}

function parseDate(value) {
  let iso = value.match(/^\d{4}-\d{2}-\d{2}\b/)?.[0];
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

export function readConfirmation(text, currency) {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/&(?:#x20|#32|nbsp);/gi, ' ').replace(/&(?:#x9|#9);/gi, '\t').replace(/\\[ \t]*$/gm, '').replace(/[^\S\n\t]/g, ' ');
  const provider = normalized.match(/\bbooking\.com\b/i) ? 'Booking.com' : normalized.match(/\btrip\.com\b/i) ? 'Trip.com' : '';
  // Gmail can include a summary and previews of older messages above a complete reservation.
  const sections = provider === 'Booking.com' ? [...normalized.matchAll(/^\s*Reservation details[ \t]*$/gim)] : [];
  const detailsStart = sections.at(-1)?.index;
  const details = detailsStart == null ? normalized : normalized.slice(detailsStart);
  const header = detailsStart == null ? '' : normalized.slice(0, detailsStart);
  const checkIn = field(details, 'check[ -]?in(?: date)?|入住日期');
  const checkOut = field(details, 'check[ -]?out(?: date)?|退房日期');
  const stay = detailsStart != null || Boolean(checkIn || checkOut) || /hotel name|property name|酒店名称/i.test(details);
  const pickup = parseDate(field(normalized, 'pick[ -]?up(?: date)?|取车日期'));
  const dropoff = parseDate(field(normalized, 'drop[ -]?off(?: date)?|return date|还车日期'));
  const subject = field(normalized, 'subject|主题');
  const rental = Boolean(pickup || dropoff) || /\bcar (?:rental|hire)\b/i.test(subject);
  const transport = /flight number|train number|航班号|车次/i.test(details);
  const attraction = /attraction name|景点名称/i.test(details);
  const referenceLabels = 'booking (?:number|reference|id|no\\.?)|confirmation(?: number| code)?|reservation (?:number|id)|订单编号|订单号|预订编号|确认编号';
  const bookingHeaders = [...header.matchAll(/\bBooking\.com[ \t]+Confirmation[ \t]*[:：][ \t]*([a-z0-9-]+)/gi)];
  const reference = (bookingHeaders.at(-1)?.[1] || field(details, referenceLabels) || field(header, referenceLabels))
    .match(/^[A-Z0-9][A-Z0-9-]{3,39}(?![A-Z0-9-])/i)?.[0] ?? '';
  const title = rental ? 'Car Rental' : field(details, 'hotel name|property name|accommodation name|attraction name|酒店名称|住宿名称|景点名称')
    || normalized.match(/\byour booking is confirmed at[ \t]+([^\n]+)/i)?.[1].trim()
    || subject;
  const nights = Number(field(details, 'your reservation').match(/^(\d{1,3})\s+nights?\b/i)?.[1]) || 0;
  const checkoutDate = parseDate(checkOut);
  const date = rental ? pickup : parseDate(checkIn || field(details, 'departure date|visit date|出发日期|游览日期')) || shiftDate(checkoutDate, -nights);
  const endDate = rental ? dropoff : checkoutDate || (stay ? shiftDate(date, nights) : '');
  const price = field(details, 'total(?: price| cost| paid| amount)?|grand total|总价|总金额');
  const codeFirst = price.match(/^([A-Z]{3})\s*([\d,]+(?:\.\d+)?)$/i);
  const codeLast = price.match(/^([\d,]+(?:\.\d+)?)\s*([A-Z]{3})$/i);
  const priceCurrency = (codeFirst?.[1] ?? codeLast?.[2])?.toUpperCase();
  const priceAmount = codeFirst?.[2] ?? codeLast?.[1] ?? '';
  let cost = null;
  let foreignPrice = '';
  if (priceCurrency && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(priceAmount)) {
    if (priceCurrency === currency) {
      try { cost = minorUnits(priceAmount.replaceAll(',', ''), currency); } catch {}
    } else {
      foreignPrice = priceCurrency + ' ' + priceAmount;
    }
  }

  return { provider, title: title.slice(0, 120), reference, date, endDate: endDate >= date ? endDate : '', cost, foreignPrice,
    category: rental ? 'transport' : stay ? 'stay' : transport ? 'transport' : attraction ? 'attraction' : undefined };
}
