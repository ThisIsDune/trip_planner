// Supabase calls: snapshot, versioned update and RPCs with request IDs (IMPLEMENTATION.md §1.3, §4.1, §4.3).
// Every failure becomes an ApiError whose code is a strings.js key the UI can show.
import { authClient } from './auth.js';
import { DEFAULT_CURRENCY } from './model.js';

export class ApiError extends Error {
  constructor(code, current = null) {
    super(code);
    this.code = code;
    this.current = current;
  }
}

const offline = () => globalThis.navigator?.onLine === false;

export function classify(error) {
  if (offline() || (!error.code && /fetch|network|load failed/i.test(error.message ?? ''))) return 'offlineSave';
  if (error.code === '42501' || error.code === 'PGRST301' || error.status === 401 || error.status === 403) return 'forbidden';
  if (error.code === 'PGRST204' && /\bopens_(?:at(?:_local)?|zone)\b/.test(error.message)) return 'bookingOpeningUnavailable';
  if (error.code === 'PGRST205' && /\bbooking_reminder\b/.test(error.message)) return 'reminderStorageUnavailable';
  if (error.message === 'organizer_fixed') return 'organizerFixed';
  if (error.message === 'too_many_invites') return 'tooManyInvites';
  if (error.message === 'date_outside_trip') return 'dateOutsideTrip';
  if (error.message === 'dates_in_use') return 'datesInUse';
  if (error.message === 'stale_suggestion') return 'staleSuggestion';
  if (error.message === 'invalid_shares') return 'sharesMustAdd';
  if (error.message === 'invalid_member') return 'invalidMember';
  if (error.message === 'invalid_amount') return 'amountError';
  if (error.message === 'invalid_category') return 'chooseCategory';
  if (error.code === 'P0002') return 'notAvailable';
  if (/^(22|23)/.test(error.code ?? '')) return 'invalidInput';
  return 'saveError';
}

async function run(query) {
  if (offline()) throw new ApiError('offlineSave');
  let result;
  try { result = await query; } catch (error) { throw new ApiError(classify(error)); }
  if (result.error) throw new ApiError(classify(result.error));
  return result.data;
}

export const requestId = () => crypto.randomUUID();

export async function rpc(name, args) {
  const db = await authClient();
  return run(db.rpc(name, args));
}

export const listTrips = () => rpc('list_trips');
export const snapshot = tripId => rpc('trip_snapshot', { p_trip: tripId });

// The cheap freshness check run on every refresh (§4.2). Null means no access.
export async function revision(tripId) {
  const db = await authClient();
  const rows = await run(db.from('trip').select('revision').eq('id', tripId));
  return rows[0]?.revision ?? null;
}

// Single-record edit filtered on the version the editor started from. Zero rows updated is a conflict
// (someone saved first), a refusal (the role no longer allows it) or a missing record.
export async function updateVersioned(table, id, version, values, columns) {
  const db = await authClient();
  const rows = await run(db.from(table).update(values).eq('id', id).eq('version', version).select(columns));
  if (rows.length) return rows[0];
  const current = (await run(db.from(table).select(columns).eq('id', id)))[0];
  if (!current) throw new ApiError('notAvailable');
  throw new ApiError(current.version === version ? 'forbidden' : 'editConflict', current);
}

export const createTrip = (request, values) => rpc('create_trip', {
  p_request_id: request, p_title: values.title, p_destination: values.destination,
  p_start: values.start, p_end: values.end, p_currency: values.currency ?? DEFAULT_CURRENCY
});

export async function deleteSharedTrip(tripId) {
  const db = await authClient();
  const rows = await run(db.from('trip').delete().eq('id', tripId).select('id'));
  if (!rows.length) throw new ApiError('forbidden');
}

export const createInvite = (tripId, role) => rpc('create_invite', { p_trip: tripId, p_role: role });
export const peekInvite = token => rpc('peek_invite', { p_token: token });
export const redeemInvite = token => rpc('redeem_invite', { p_token: token });

export async function revokeInvite(inviteId) {
  const db = await authClient();
  const rows = await run(db.from('invite').update({ revoked_at: new Date().toISOString() }).eq('id', inviteId).select('id'));
  if (!rows.length) throw new ApiError('forbidden');
}

// The signed-in person's chosen face, or null when they haven't picked one.
export async function myAvatar(userId) {
  const db = await authClient();
  const rows = await run(db.from('profile').select('avatar').eq('user_id', userId));
  return rows[0]?.avatar ?? null;
}
export const setAvatar = key => rpc('set_avatar', { p_avatar: key });

export async function myBookingReminders() {
  const db = await authClient();
  return run(db.from('booking_reminder').select('*'));
}

export const updateMember = (member, values) => updateVersioned('trip_member', member.id, member.version, values, 'id, version, role, state');

// Inserts with a client-assigned ID, so a retry after a lost response finds the first row instead of a duplicate.
export async function insertRow(table, values, columns) {
  if (offline()) throw new ApiError('offlineSave');
  const db = await authClient();
  const result = await db.from(table).insert(values).select(columns).then(value => value, error => ({ error }));
  if (result.error?.code === '23505') {
    const rows = await run(db.from(table).select(columns).eq('id', values.id));
    if (rows[0]) return rows[0];
  }
  if (result.error) throw new ApiError(offline() ? 'offlineSave' : classify(result.error));
  return result.data[0];
}

export async function deleteRow(table, id) {
  const db = await authClient();
  const rows = await run(db.from(table).delete().eq('id', id).select('id'));
  if (!rows.length) {
    const still = await run(db.from(table).select('id').eq('id', id));
    if (still.length) throw new ApiError('forbidden');
  }
}

// Insert by key columns, or change only `changes` on the row those keys already name (personal codes). Not an
// upsert: ON CONFLICT DO UPDATE needs update rights on every inserted column, and members may update only the code.
export async function insertOrUpdate(table, keys, changes) {
  if (offline()) throw new ApiError('offlineSave');
  const db = await authClient();
  const result = await db.from(table).insert({ ...keys, ...changes }).then(value => value, error => ({ error }));
  if (!result.error) return;
  if (result.error.code !== '23505') throw new ApiError(offline() ? 'offlineSave' : classify(result.error));
  let query = db.from(table).update(changes);
  for (const [column, value] of Object.entries(keys)) query = query.eq(column, value);
  const rows = await run(query.select(Object.keys(keys).join(',')));
  if (!rows.length) throw new ApiError('forbidden');
}
