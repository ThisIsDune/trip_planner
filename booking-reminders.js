export const reminderPresets = [1440, 10, 0];
const minute = 60000;

export function futureOffsets(instant, offsets, now = Date.now()) {
  const at = Date.parse(instant);
  return [...new Set(offsets)].filter(offset => Number.isInteger(offset) && offset >= 0 && offset <= 40320 && at - offset * minute > now)
    .sort((a, b) => b - a).slice(0, 5);
}

export function calendarEvent({ eventId, reminderId, title, instant, offsets, bookingUrl }) {
  return {
    id: eventId, summary: title, description: bookingUrl,
    start: { dateTime: new Date(instant).toISOString() }, end: { dateTime: new Date(Date.parse(instant) + 5 * minute).toISOString() },
    visibility: 'private', transparency: 'transparent', attendees: [],
    reminders: { useDefault: false, overrides: offsets.map(minutes => ({ method: 'popup', minutes })) },
    extendedProperties: { private: { reminderId } }
  };
}

function ownedEvent(event, record) {
  if (!event || event.id !== record.event_id || event.extendedProperties?.private?.reminderId !== record.id) {
    throw new Error('calendarNotOwned');
  }
  return event;
}

async function getEvent(call, record) {
  const { status, data } = await call('GET', record.event_id);
  if (status === 404) return { missing: true };
  if (status === 410 || data?.status === 'cancelled') return { cancelled: true };
  if (status !== 200) throw new Error('calendarRequestFailed');
  return { event: ownedEvent(data, record) };
}

function accepted(response, record) {
  if (response.status === 404 || response.status === 410) throw new Error('calendarMissing');
  if (response.status === 412 || response.status === 409) throw new Error('calendarConflict');
  if (response.status !== 200 && response.status !== 201) throw new Error('calendarRequestFailed');
  if (!response.data) throw Object.assign(new Error('calendarRequestFailed'), { uncertain: true });
  return ownedEvent(response.data, record);
}

function matchesSchedule(event, body) {
  if (Date.parse(event.start?.dateTime) !== Date.parse(body.start.dateTime) || event.reminders?.useDefault !== false) return false;
  const expected = body.reminders.overrides.map(item => item.minutes).sort((a, b) => a - b);
  const overrides = event.reminders.overrides ?? [];
  if (overrides.length !== expected.length || overrides.some(item => item.method !== 'popup')) return false;
  const actual = overrides.map(item => item.minutes).sort((a, b) => a - b);
  return actual.every((minutes, index) => minutes === expected[index]);
}

export async function writeCalendarEvent(call, record, body) {
  const { id, ...patch } = body;
  async function save(method, eventId, payload, etag) {
    const written = accepted(await call(method, eventId, payload, etag), record);
    if (matchesSchedule(written, body)) return written;
    const { event } = await getEvent(call, record);
    if (!event) throw new Error('calendarMissing');
    if (matchesSchedule(event, body)) return event;
    throw Object.assign(new Error('calendarNotificationMismatch'), { event });
  }

  if (record.event_confirmed) {
    const { event } = await getEvent(call, record);
    if (!event) throw new Error('calendarMissing');
    return save('PATCH', record.event_id, patch, event.etag);
  }
  try { return await save('POST', '', body); }
  catch (error) {
    if (!error.uncertain && error.message !== 'calendarConflict') throw error;
    const { event, cancelled } = await getEvent(call, record);
    if (event) {
      return matchesSchedule(event, body) ? event : save('PATCH', record.event_id, patch, event.etag);
    }
    if (cancelled) throw new Error('calendarMissing');
    return save('POST', '', body);
  }
}

export async function deleteCalendarEvent(call, record) {
  const { event } = await getEvent(call, record);
  if (!event) return;
  const { status } = await call('DELETE', record.event_id, undefined, event.etag);
  if ([204, 404, 410].includes(status)) return;
  if (status === 412) throw new Error('calendarConflict');
  throw new Error('calendarRequestFailed');
}

export function calendarEventLink(link) {
  try {
    const url = new URL(link);
    return url.origin === 'https://calendar.google.com' || (url.origin === 'https://www.google.com' && url.pathname.startsWith('/calendar/'))
      ? url.href : '';
  } catch { return ''; }
}
