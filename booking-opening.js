import { resolveWallTime } from './zones.js';

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function bookingOpening({ date = '', time = '', zone = '', choice = '' }) {
  zone = zone.trim();
  if (!date && !time && !zone) return { opensAtLocal: '', opensZone: '', opensAt: '' };
  if (!date || !time || !zone) throw new Error('openingIncomplete');
  const opensAtLocal = `${date}T${time}`;
  const { status, instants } = resolveWallTime(opensAtLocal, zone);
  if (status === 'invalid') throw new Error('openingInvalid');
  if (status === 'gap') throw new Error('openingGap');
  const opensAt = instants.length === 1 ? instants[0] : instants.find(instant => instant === choice);
  if (!opensAt) throw new Error('openingChoose');
  return { opensAtLocal, opensZone: zone, opensAt };
}

export function openingTimeText(instant, zone, locale) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
  }).format(new Date(instant));
}

export function nextBookingOpening(bookings, now = Date.now()) {
  let next;
  for (const booking of bookings) {
    const at = Date.parse(booking.opensAt);
    if (booking.status === 'todo' && booking.opensZone && at > now && (!next || at < Date.parse(next.opensAt))) next = booking;
  }
  return next;
}
