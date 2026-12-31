import { AIRPORT_ZONES } from './airports.js';

const isEnglish = locale => locale === 'en' || String(locale).startsWith('en-');

export function clockText(value, locale) {
  const [h, m] = value.split(':').map(Number);
  if (isEnglish(locale)) {
    const hour = h % 12 || 12;
    return hour + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm');
  }
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' })
    .format(new Date('2000-01-01T' + value + ':00Z'));
}

export function durationText(minutes, locale) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (isEnglish(locale)) return [h ? h + 'h' : '', m ? m + 'm' : ''].filter(Boolean).join(' ') || '0m';
  return (h ? h + '小时' : '') + (m ? m + '分' : '') || '0分';
}

// UTC offset in minutes of an IANA zone at a given local wall-clock time.
function offsetMinutes(zone, date, time) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = at => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(new Date(at)).find(p => p.type === 'timeZoneName').value;
    const match = name.match(/GMT([+-])(\d\d):(\d\d)/);
    return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  };
  // Resolve the offset in force at the local time (handles DST changes near the guess).
  return offsetAt(guess - offsetAt(guess) * 60000);
}

export function utcMs(zone, date, time) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - offsetMinutes(zone, date, time) * 60000;
}

export function flightMinutes({ from, to, startDate, startTime, endDate, endTime }) {
  const fromZone = AIRPORT_ZONES[from];
  const toZone = AIRPORT_ZONES[to];
  if (!fromZone || !toZone || !startDate || !startTime || !endDate || !endTime) return null;
  return Math.round((utcMs(toZone, endDate, endTime) - utcMs(fromZone, startDate, startTime)) / 60000);
}

// A short name for an airport's time zone at a local date and time: ET, PT, CT, MT or HST in North America, GMT/BST or
// CET/CEST in Europe, and the offset elsewhere (GMT+9). Null for an unknown airport or a missing date.
export function zoneLabel(airport, date, time = '12:00') {
  const zone = AIRPORT_ZONES[airport];
  if (!zone || !date) return null;
  const at = new Date(utcMs(zone, date, time || '12:00'));
  const name = (locale, style) => new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: style })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value;
  const generic = name('en-US', 'shortGeneric');
  if (/^[A-Z]{2,4}$/.test(generic)) return generic;
  return name('en-GB', 'short');
}
