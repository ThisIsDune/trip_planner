// Matching an imported confirmation to the trip's to-dos (IMPLEMENTATION.md §6.4). Pure, so it runs in Node tests.
// A candidate is a `todo` booking of the same category whose dates overlap the confirmation's and whose city, when
// both are known, is the same. Candidates are ranked: same identifier, then same city, then title words in common.

const norm = value => (value ?? '').toString().trim().toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const words = value => new Set(norm(value).split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2));

// The to-do's day range: its reservation dates, else the linked stop's day or its itinerary date.
export function taskRange(trip, booking) {
  const linked = trip.stops.find(stop => stop.id === booking.stopId)?.date || booking.date;
  const start = booking.bookingStart || linked || booking.bookingEnd || '';
  return { start, end: booking.bookingEnd || start };
}

function cityOf(trip, booking) {
  return booking.city || trip.stops.find(stop => stop.id === booking.stopId)?.city || '';
}

// draft: { category, date, endDate, city, reference, provider, title }. Returns to-dos, best match first.
export function matchingTasks(trip, draft) {
  const draftStart = draft.date || draft.endDate || '';
  const draftEnd = draft.endDate || draftStart;
  const reference = norm(draft.reference);
  const city = norm(draft.city);
  const titleWords = words(draft.title);
  return trip.bookings
    .filter(booking => {
      if (booking.status !== 'todo' || (draft.category && draft.category !== booking.category)) return false;
      const { start, end } = taskRange(trip, booking);
      if (start && draftStart && (start > draftEnd || end < draftStart)) return false;
      const taskCity = norm(cityOf(trip, booking));
      return !city || !taskCity || taskCity === city;
    })
    .map((booking, index) => {
      const sameReference = Boolean(reference) && norm(booking.reference) === reference;
      const sameCity = Boolean(city) && norm(cityOf(trip, booking)) === city;
      const shared = [...words(booking.title)].filter(word => titleWords.has(word)).length;
      return { booking, index, score: (sameReference ? 100 : 0) + (sameCity ? 10 : 0) + Math.min(shared, 9) };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.booking);
}

// What saving a confirmed match changes on the to-do: it becomes booked with the confirmation's fields. The booking
// ID, stop link, itinerary date and files stay, so links from the itinerary keep working (§6.4).
export function completeTask(task, values) {
  const { stopId, date, files, id, version } = task;
  return {
    ...task, ...values, id, version, stopId, date, files,
    status: 'booked',
    notes: [task.notes, values.notes].filter(Boolean).filter((note, index, all) => all.indexOf(note) === index).join('\n').slice(0, 4000)
  };
}
