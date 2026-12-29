// Pure rules for shared trips: roles, roster, invites and snapshot reconciliation (IMPLEMENTATION.md §3, §4, §6.2).
// No browser APIs, so everything here runs in Node tests.

export const roleLabels = { organizer: 'organizer', editor: 'canEdit', viewer: 'canView' };
const roleOrder = { organizer: 0, editor: 1, viewer: 2 };

// What the current traveler may do. Trips stored only on this device belong to their single local user.
export function can(trip, capability) {
  if (!trip) return false;
  if (!trip.shared) return true;
  if (capability === 'edit') return trip.role === 'editor' || trip.role === 'organizer';
  if (capability === 'manage') return trip.role === 'organizer';
  return capability === 'read' && Boolean(trip.role);
}

// Stops, bookings, ideas and expenses move to the server in Phases 3 to 5. Until then they exist only on device trips.
export const canEditContent = trip => Boolean(trip) && !trip.shared;

// A server trip (list_trips row or trip_snapshot) in the shape the screens already use.
export function fromServer(row, { members = row.members, invites = [], syncedAt = null } = {}) {
  return {
    id: row.id, title: row.title, destination: row.destination ?? '', start: row.start, end: row.end,
    currency: row.currency, image: row.image ?? '', revision: row.revision, version: row.version, role: row.role,
    members: members ?? [], invites, syncedAt, shared: true,
    budget: null, stops: [], bookings: [], expenses: []
  };
}

// Merges a fresh list_trips result into the cache. Trips that disappeared lost access (removed, or deleted).
// Invites come only with a snapshot, so they are kept while the revision is unchanged.
export function reconcile(cached, rows, syncedAt) {
  const previous = new Map(cached.map(trip => [trip.id, trip]));
  const trips = rows.map(row => {
    const old = previous.get(row.id);
    const current = old && old.revision === row.revision;
    const trip = fromServer(row, { invites: current ? old.invites : [], syncedAt });
    return current && old.invitesLoaded ? { ...trip, invitesLoaded: true } : trip;
  });
  const listed = new Set(rows.map(row => row.id));
  return { trips, removed: cached.filter(trip => !listed.has(trip.id)).map(trip => trip.id) };
}

// Active members, organizer first, then editors and viewers, each in join order (server order).
export function rosterRows(members, userId) {
  return members
    .map((member, index) => ({ ...member, index, self: member.userId === userId }))
    .filter(member => member.state === 'active')
    .sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.index - b.index);
}

export function pendingInvites(invites, now = Date.now()) {
  return invites.filter(invite => !invite.redeemedAt && !invite.revokedAt && Date.parse(invite.expiresAt) > now);
}

// The token travels in the fragment, so it never reaches a server, log or referrer (§6.2).
export const inviteLink = (origin, token) => `${origin}/join#${token}`;
export const readInviteToken = hash => /^#([0-9a-f]{64})$/.exec(hash ?? '')?.[1] ?? null;

// Trip editor values to database columns.
export function tripPatch(values) {
  return {
    title: values.title.trim(), destination: (values.destination ?? '').trim(),
    start_date: values.start, end_date: values.end, currency: values.currency
  };
}

export function tripValues(row) {
  return { title: row.title, destination: row.destination, start: row.start_date ?? row.start, end: row.end_date ?? row.end, currency: row.currency };
}
