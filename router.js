// Path routes for the app shell (IMPLEMENTATION.md §5.1). Pure functions, so they run in Node tests.

const routes = [
  ['/', 'trips'],
  ['/account', 'account'],
  ['/join', 'join'],
  ['/new', 'trips', 'new'],
  ['/new/scratch', 'trips', 'scratch'],
  ['/new/import', 'trips', 'import'],
  ['/trips/:tripId/people', 'trips', 'people'],
  ['/trips/:tripId', 'itinerary'],
  ['/trips/:tripId/itinerary', 'itinerary'],
  ['/trips/:tripId/map', 'map'],
  ['/trips/:tripId/stops/:stopId', 'itinerary', 'stop'],
  ['/trips/:tripId/stops/:stopId/move', 'itinerary', 'move'],
  ['/trips/:tripId/stops/:stopId/remove', 'itinerary', 'remove'],
  ['/trips/:tripId/stops/:stopId/location', 'map', 'location'],
  ['/trips/:tripId/bookings', 'bookings'],
  ['/trips/:tripId/bookings/:bookingId', 'bookings', 'booking'],
  ['/trips/:tripId/bookings/:bookingId/reminders', 'bookings', 'reminders'],
  ['/trips/:tripId/files/:fileId', 'ticket'],
  ['/trips/:tripId/ideas', 'ideas'],
  ['/trips/:tripId/ideas/new', 'ideas', 'newIdea'],
  ['/trips/:tripId/ideas/:ideaId/schedule', 'ideas', 'schedule'],
  ['/trips/:tripId/expenses', 'expenses'],
  ['/trips/:tripId/expenses/new', 'expenses', 'expense'],
  ['/trips/:tripId/expenses/:expenseId', 'expenses', 'expense'],
  ['/trips/:tripId/balances', 'expenses'], // the Balances tab was removed; old links open Expenses
  ['/trips/:tripId/settle', 'settle']
].map(([pattern, name, sheet = '']) => ({ parts: pattern.split('/').filter(Boolean), name, sheet }));

export const workspaceTabs = ['itinerary', 'bookings', 'ideas', 'expenses'];

export function parse(url) {
  const { pathname, searchParams } = new URL(url, 'http://app.invalid');
  const parts = pathname.split('/').filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return null; }
  });
  const query = Object.fromEntries(searchParams);
  for (const route of routes) {
    if (route.parts.length !== parts.length) continue;
    const params = {};
    const matches = route.parts.every((part, index) => {
      if (parts[index] === null) return false;
      if (part.startsWith(':')) {
        params[part.slice(1)] = parts[index];
        return parts[index] !== '';
      }
      return part === parts[index];
    });
    if (matches) return { name: route.name, sheet: route.sheet, params, query };
  }
  return { name: 'missing', sheet: '', params: {}, query };
}

const segment = value => encodeURIComponent(value);

export function href(name, params = {}, query = {}) {
  const tripId = params.tripId === undefined ? '' : segment(params.tripId);
  const path = {
    trips: '/',
    account: '/account',
    join: '/join',
    new: '/new',
    scratch: '/new/scratch',
    import: '/new/import',
    people: `/trips/${tripId}/people`,
    itinerary: `/trips/${tripId}/itinerary`,
    map: `/trips/${tripId}/map`,
    stop: `/trips/${tripId}/stops/${segment(params.stopId ?? '')}`,
    move: `/trips/${tripId}/stops/${segment(params.stopId ?? '')}/move`,
    remove: `/trips/${tripId}/stops/${segment(params.stopId ?? '')}/remove`,
    location: `/trips/${tripId}/stops/${segment(params.stopId ?? '')}/location`,
    bookings: `/trips/${tripId}/bookings`,
    booking: `/trips/${tripId}/bookings/${segment(params.bookingId ?? '')}`,
    reminders: `/trips/${tripId}/bookings/${segment(params.bookingId ?? '')}/reminders`,
    ticket: `/trips/${tripId}/files/${segment(params.fileId ?? '')}`,
    ideas: `/trips/${tripId}/ideas`,
    newIdea: `/trips/${tripId}/ideas/new`,
    scheduleIdea: `/trips/${tripId}/ideas/${segment(params.ideaId ?? '')}/schedule`,
    expenses: `/trips/${tripId}/expenses`,
    expense: `/trips/${tripId}/expenses/${params.expenseId ? segment(params.expenseId) : 'new'}`,
    settle: `/trips/${tripId}/settle`
  }[name];
  if (path === undefined) throw new RangeError('Unknown route ' + name);
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== '')).toString();
  return search ? path + '?' + search : path;
}

// Links from the previous hash-based app: #trip/{id}/{itinerary|bookings|budget}.
export function legacyHashTarget(hash) {
  const [kind, tripId, tab] = hash.replace(/^#/, '').split('/');
  if (kind !== 'trip' || !tripId) return null;
  const name = tab === 'budget' ? 'expenses' : tab === 'bookings' ? 'bookings' : 'itinerary';
  return href(name, { tripId });
}
