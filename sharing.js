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

// What a traveler may change: `plan` (stops and ideas), `bookings` (bookings and files) and `expenses` (the shared
// ledger). The ledger needs travelers, so it exists only on shared trips; a device trip's old budget entries are
// read-only until the Phase 7 move.
export function canEditContent(trip, kind = 'bookings') {
  if (!trip) return false;
  if (!trip.shared) return kind !== 'expenses';
  return can(trip, 'edit');
}

// A server trip (list_trips row or trip_snapshot) in the shape the screens already use.
export function fromServer(row, { members = row.members, invites = [], stops = [], ideas = [], bookings = [], expenses = [], settlements = [], syncedAt = null } = {}) {
  return {
    id: row.id, title: row.title, destination: row.destination ?? '', start: row.start, end: row.end,
    currency: row.currency, image: row.image ?? '', revision: row.revision, version: row.version, role: row.role,
    members: members ?? [], invites, syncedAt, shared: true,
    stops, ideas, bookings: bookings.map(booking => ({
      ...booking, kind: booking.kind ?? null, number: booking.number ?? '', from: booking.from ?? '', to: booking.to ?? '',
      travelers: booking.travelers ?? [], codes: booking.codes ?? {},
      files: (booking.files ?? []).map(file => ({ ...file, memberId: file.memberId ?? '' }))
    })), expenses, settlements
  };
}

export const fromSnapshot = (snapshot, syncedAt) => ({
  ...fromServer(snapshot.trip, { ...snapshot, syncedAt }),
  complete: true
});

// Merges a fresh list_trips result into the cache. Trips that disappeared lost access (removed, or deleted).
// Content comes only with a snapshot, so the cached copy is kept and shown until a newer snapshot replaces it;
// `complete` says whether that copy matches the current revision.
export function reconcile(cached, rows, syncedAt) {
  const previous = new Map(cached.map(trip => [trip.id, trip]));
  const trips = rows.map(row => {
    const old = previous.get(row.id);
    const trip = fromServer(row, old ? { invites: old.invites, stops: old.stops, ideas: old.ideas ?? [], bookings: old.bookings,
      expenses: old.expenses ?? [], settlements: old.settlements ?? [], syncedAt } : { syncedAt });
    // Copies saved before Phase 4 have bookings without file lists; refetch them instead of trusting them.
    const current = old?.complete && old.revision === row.revision && (old.bookings ?? []).every(booking => Array.isArray(booking.files))
      && Array.isArray(old.settlements);
    return current ? { ...trip, complete: true } : trip;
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
    start_date: values.start, end_date: values.end,
    // The trip editor no longer asks for a currency (amounts carry their own), so only send it when given.
    ...(values.currency ? { currency: values.currency } : {})
  };
}

export function tripValues(row) {
  return { title: row.title, destination: row.destination, start: row.start_date ?? row.start, end: row.end_date ?? row.end, currency: row.currency };
}
