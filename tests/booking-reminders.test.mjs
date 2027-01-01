import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarEvent, calendarEventLink, calendarReminderTime, deleteCalendarEvent, writeCalendarEvent } from '../booking-reminders.js';
import { href, parse } from '../router.js';
import { reminderSheet } from '../screens/reminders.js';

const record = { id: 'owner-reminder', event_id: 'tm012345', event_confirmed: false };
const opening = '2027-01-14T08:00:00-05:00';
const instant = calendarReminderTime(opening);
const body = calendarEvent({ eventId: record.event_id, reminderId: record.id, title: 'Booking reminder: Dinner',
  instant, bookingUrl: 'https://example.test/trips/t/bookings/b' });
const owned = { ...body, etag: 'event-version' };

test('an 8 am opening places the event and its only notification at 7 am', () => {
  assert.equal(body.start.dateTime, '2027-01-14T12:00:00.000Z');
  assert.equal(body.end.dateTime, '2027-01-14T12:05:00.000Z');
  assert.deepEqual(body.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] });
  assert.equal(body.visibility, 'private');
  assert.equal(body.transparency, 'transparent');
  assert.deepEqual(body.attendees, []);
  assert.equal(body.extendedProperties.private.reminderId, record.id);
});

test('subtracts one elapsed hour across midnight and daylight saving changes', () => {
  assert.equal(calendarReminderTime('2027-01-14T00:30:00Z'), '2027-01-13T23:30:00.000Z');
  assert.equal(calendarReminderTime('2027-03-14T03:30:00-04:00'), '2027-03-14T06:30:00.000Z');
  assert.equal(calendarReminderTime(''), '');
});

test('the reminder sheet offers a single Calendar action and an in-app-only choice', () => {
  const { html } = reminderSheet({ id: 't' }, { id: 'b', title: 'Dinner', status: 'todo', opensAt: opening });
  assert.match(html, /Add to Google Calendar/);
  assert.match(html, /Keep in-app reminder only/);
  assert.doesNotMatch(html, /type="checkbox"|type="datetime-local"/);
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

test('moves an existing opening-time event and reads it back if needed', async () => {
  const methods = [];
  const legacy = { ...owned, start: { dateTime: opening } };
  const result = await writeCalendarEvent(async (method, id, data) => {
    methods.push(method);
    assert.equal(id, record.event_id);
    if (method === 'PATCH') {
      assert.deepEqual(data.start, body.start);
      assert.deepEqual(data.reminders, body.reminders);
      return { status: 200, data: { ...owned, reminders: undefined } };
    }
    return { status: 200, data: methods.length === 1 ? legacy : owned };
  }, { ...record, event_confirmed: true }, body);
  assert.deepEqual(methods, ['GET', 'PATCH', 'GET']);
  assert.deepEqual(result, owned);
});

test('does not confirm a save when Calendar kept the event at the opening time', async () => {
  const returned = { ...owned, start: { dateTime: opening } };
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
