// Date-derived trip status and My trips ordering (IMPLEMENTATION.md §5.3). Dates are ISO yyyy-mm-dd strings
// in the viewer's calendar, so comparisons and differences never depend on time of day.

const dayNumber = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

export function addDays(iso, days) {
  return new Date((dayNumber(iso) + days) * 86400000).toISOString().slice(0, 10);
}

export function localToday(now = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// { kind: 'days', days } | { kind: 'tomorrow' | 'today' | 'inProgress' | 'completed' }
export function tripStatus(trip, today) {
  if (today < trip.start) {
    const days = daysBetween(today, trip.start);
    return days === 1 ? { kind: 'tomorrow' } : { kind: 'days', days };
  }
  if (today === trip.start) return { kind: 'today' };
  if (today <= trip.end) return { kind: 'inProgress' };
  return { kind: 'completed' };
}

const phase = (trip, today) => trip.end < today ? 2 : trip.start <= today ? 0 : 1;

// Active trips by start, then future trips by ascending start, then completed trips by most recent end.
// The featured trip is the first active or future trip; completed trips are never featured.
export function arrangeTrips(trips, today) {
  const ordered = [...trips].sort((a, b) => {
    const group = phase(a, today) - phase(b, today);
    if (group) return group;
    const key = phase(a, today) === 2 ? b.end.localeCompare(a.end) : a.start.localeCompare(b.start);
    return key || String(a.id).localeCompare(String(b.id));
  });
  const featured = ordered[0] && phase(ordered[0], today) < 2 ? ordered[0] : null;
  return { featured, others: featured ? ordered.slice(1) : ordered };
}
