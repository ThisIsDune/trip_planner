import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarEvent, calendarEventLink, deleteCalendarEvent, futureOffsets, writeCalendarEvent } from '../booking-reminders.js';
import { href, parse } from '../router.js';

const record = { id: 'owner-reminder', event_id: 'tm012345', event_confirmed: false };
const instant = '2027-03-07T23:57:00Z';
const body = calendarEvent({ eventId: record.event_id, reminderId: record.id, title: 'Booking reminder: Dinner',
  instant, offsets: [10, 0], bookingUrl: 'https://example.test/trips/t/bookings/b' });
const owned = { ...body, etag: 'event-version' };

test('schedules only future offsets and keeps a zero-minute popup', () => {
  assert.deepEqual(futureOffsets(instant, [1440, 10, 0, 10, -1, 40321], Date.parse('2027-03-07T23:45Z')), [10, 0]);
  assert.deepEqual(futureOffsets(instant, [0], Date.parse(instant)), []);
  assert.equal(body.end.dateTime, '2027-03-08T00:02:00.000Z');
  assert.deepEqual(body.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }, { method: 'popup', minutes: 0 }] });
  assert.equal(body.visibility, 'private');
  assert.equal(body.transparency, 'transparent');
  assert.deepEqual(body.attendees, []);
  assert.equal(body.extendedProperties.private.reminderId, record.id);
});

test('a lost insert response reconciles to the same owned event', async () => {
  const methods = [];
  const result = await writeCalendarEvent(async method => {
    methods.push(method);
    if (method === 'POST') throw Object.assign(new Error('calendarRequestFailed'), { uncertain: true });
    return { status: 200, data: owned };
  }, record, body);
  assert.deepEqual(methods, ['POST', 'GET']);
  assert.equal(result.id, record.event_id);
});

test('one day before keeps the event at opening and saves only a day-before notification', async () => {
  const requested = calendarEvent({ eventId: record.event_id, reminderId: record.id,
    title: 'Booking opens: Dinner', instant, offsets: [1440], bookingUrl: body.description });
  const result = await writeCalendarEvent(async (method, id, data) => {
    assert.equal(method, 'POST');
    assert.equal(data.start.dateTime, '2027-03-07T23:57:00.000Z');
    assert.deepEqual(data.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 1440 }] });
    return { status: 200, data };
  }, record, requested);
  assert.deepEqual(result.reminders, requested.reminders);
});

test('verifies all three notifications when an update response omits them', async () => {
  const requested = calendarEvent({ eventId: record.event_id, reminderId: record.id,
    title: 'Booking opens: Dinner', instant, offsets: [1440, 10, 0], bookingUrl: body.description });
  const methods = [];
  const returned = { ...requested, reminders: { useDefault: false, overrides: [...requested.reminders.overrides].reverse() } };
  const result = await writeCalendarEvent(async (method, id, data) => {
    methods.push(method);
    if (method === 'PATCH') {
      assert.deepEqual(data.reminders, requested.reminders);
      return { status: 200, data: { ...owned, reminders: undefined } };
    }
    return { status: 200, data: methods.length === 1 ? owned : returned };
  }, { ...record, event_confirmed: true }, requested);
  assert.deepEqual(methods, ['GET', 'PATCH', 'GET']);
  assert.deepEqual(result.reminders, returned.reminders);
});

test('does not confirm a save when Calendar kept only the at-opening notification', async () => {
  const returned = { ...owned, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] } };
  const methods = [];
  await assert.rejects(writeCalendarEvent(async method => {
    methods.push(method);
    return { status: 200, data: returned };
  }, record, body), error => error.message === 'calendarNotificationMismatch' && error.event.id === record.event_id);
  assert.deepEqual(methods, ['POST', 'GET']);
});

test('a conflict with another event never patches or deletes it', async () => {
  const methods = [];
  const call = async method => {
    methods.push(method);
    return method === 'POST' ? { status: 409 } : { status: 200, data: { ...owned, extendedProperties: { private: { reminderId: 'other-owner' } } } };
  };
  await assert.rejects(writeCalendarEvent(call, record, body), { message: 'calendarNotOwned' });
  await assert.rejects(deleteCalendarEvent(call, record), { message: 'calendarNotOwned' });
  assert.deepEqual(methods, ['POST', 'GET', 'GET']);
});

test('checks event ownership before editing or deleting and passes the event version', async () => {
  const methods = [];
  const call = async (method, id, data, etag) => {
    assert.equal(id, record.event_id);
    methods.push(method);
    if (method === 'GET') return { status: 200, data: owned };
    assert.equal(etag, owned.etag);
    if (method === 'PATCH') {
      assert.equal(Object.hasOwn(data, 'id'), false);
      return { status: 200, data: owned };
    }
    return { status: 204 };
  };
  await writeCalendarEvent(call, { ...record, event_confirmed: true }, body);
  await deleteCalendarEvent(call, record);
  assert.deepEqual(methods, ['GET', 'PATCH', 'GET', 'DELETE']);
});

test('a cancelled event requires recreation instead of replacing the old ID', async () => {
  const methods = [];
  await assert.rejects(writeCalendarEvent(async method => {
    methods.push(method);
    return { status: 200, data: { ...owned, status: 'cancelled' } };
  }, { ...record, event_confirmed: true }, body), { message: 'calendarMissing' });
  assert.deepEqual(methods, ['GET']);
});

test('reminders have a booking sheet URL and allow only Google Calendar links', () => {
  assert.deepEqual(parse(href('reminders', { tripId: 't', bookingId: 'b' })), {
    name: 'bookings', sheet: 'reminders', params: { tripId: 't', bookingId: 'b' }, query: {}
  });
  assert.equal(calendarEventLink('https://calendar.google.com/calendar/event?eid=example'), 'https://calendar.google.com/calendar/event?eid=example');
  assert.equal(calendarEventLink('https://calendar.google.com.example.test/calendar/event'), '');
  assert.equal(calendarEventLink('javascript:alert(1)'), '');
});
