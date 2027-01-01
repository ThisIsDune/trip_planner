import { href } from '../router.js';
import { e, findTrip, navigate, sheetHead, state, t, tf } from '../ui.js';
import { labels } from '../strings.js';
import { deviceZone, openingTimeText } from '../booking-opening.js';
import { calendarAccount, calendarClient, calendarIdentity, connectCalendar, disconnectCalendar } from '../calendar.js';
import { calendarEvent, calendarEventLink, calendarReminderTime, deleteCalendarEvent, writeCalendarEvent } from '../booking-reminders.js';
import { readReminder, remindersForAccount, saveReminder } from '../reminder-store.js';

export const reminderHref = (trip, booking) => href('reminders', { tripId: trip.id, bookingId: booking.id });
const bookingHref = (trip, booking) => href('booking', { tripId: trip.id, bookingId: booking.id });
const sameInstant = (a, b) => Date.parse(a) === Date.parse(b);
const displayTime = instant => openingTimeText(instant, deviceZone(), state.locale);
const newEventId = () => 'tm' + crypto.randomUUID().replaceAll('-', '');
const errorKey = error => [error.code, error.message].find(key => Object.hasOwn(labels, key)) ?? 'calendarRequestFailed';

export function reminderSheet(trip, booking) {
  const enabled = booking.status === 'todo' && Number.isFinite(Date.parse(booking.opensAt));
  const back = `<a class="quiet-link" href="${bookingHref(trip, booking)}" data-replace>${t('viewBooking')}</a>`;
  return {
    static: true,
    html: sheetHead(t('setReminder'), e(booking.title)) + (enabled ? `
      <form class="form-fields" data-reminders novalidate>
        <p class="muted">${e(tf('reminderOpening', { time: displayTime(booking.opensAt) }))}</p>
        <p data-reminder-offer class="muted"></p>
        <p data-reminder-status class="muted" role="status"></p>
        <p data-reminder-error class="error" role="alert"></p>
        <div class="item-actions">
          <button class="primary" type="submit" data-reminder-save disabled>${t('reminderAddCalendar')}</button>
          <button type="button" data-calendar-skip disabled>${t('reminderInAppOnly')}</button>
        </div>
        <div class="item-actions">
          <a class="quiet-link" data-calendar-open hidden target="_blank" rel="noopener noreferrer">${t('calendarOpen')}</a>
        </div>
      </form>` : `<p>${t('openingNeededForReminder')}</p>`) + back,
    mount(sheet) {
      if (enabled) mountReminders(sheet.querySelector('[data-reminders]'), trip, booking);
    }
  };
}

function mountReminders(form, trip, booking) {
  const target = calendarReminderTime(booking.opensAt);
  const save = form.querySelector('[data-reminder-save]');
  const skip = form.querySelector('[data-calendar-skip]');
  const link = form.querySelector('[data-calendar-open]');
  const offer = form.querySelector('[data-reminder-offer]');
  const status = form.querySelector('[data-reminder-status]');
  const errorLine = form.querySelector('[data-reminder-error]');
  let current;
  let oauth;
  let loaded = false;
  let busy = false;
  let missing = false;

  const isActive = () => current && current.state !== 'removed';
  const isFuture = () => Date.parse(target) > Date.now();

  function refresh() {
    const active = isActive();
    const correctSchedule = active && sameInstant(current.source_opening_at, booking.opensAt) &&
      sameInstant(current.event_at, target) && current.offsets.length === 1 && current.offsets[0] === 0;
    const saved = correctSchedule && current.state === 'applied' && current.event_confirmed && !missing;
    const url = active && !missing ? calendarEventLink(current.event_link) : '';
    const future = isFuture();
    offer.textContent = saved ? '' : future
      ? tf('reminderCalendarOffer', { time: displayTime(target) })
      : t('reminderTimePassed');
    save.textContent = t(missing ? 'calendarRecreate' : active && current.event_confirmed ? 'reminderUpdateCalendar' : 'reminderAddCalendar');
    save.hidden = saved || !future;
    save.disabled = busy || !loaded || saved || !future;
    skip.textContent = t(active ? 'calendarRemove' : 'reminderInAppOnly');
    skip.disabled = busy || !loaded;
    link.hidden = !url;
    if (url) link.href = url;
    else link.removeAttribute('href');
    status.textContent = saved ? tf('reminderCalendarSaved', { time: displayTime(target) })
      : active && (current.state === 'needs_review' || current.state === 'applied' && !correctSchedule)
        ? t('reminderNeedsReview') : '';
  }

  async function accountForReminder() {
    const account = calendarAccount();
    const subject = isActive() && current.calendar_subject;
    if (account && (!subject || account.subject === subject)) return account;
    const selected = await connectCalendar(oauth ??= await calendarIdentity());
    if (subject && selected.subject !== subject) throw new Error('calendarWrongAccount');
    return selected;
  }

  const showError = error => { errorLine.textContent = t(errorKey(error)); };
  async function work(action) {
    if (busy) return;
    busy = true;
    errorLine.textContent = '';
    refresh();
    try { await action(); }
    catch (error) {
      if (error.message === 'calendarMissing') missing = true;
      showError(error);
    } finally {
      busy = false;
      refresh();
    }
  }

  async function submit(replacing) {
    if (!isFuture()) throw new Error('reminderTimePassed');
    const google = await accountForReminder();
    if (!isFuture()) throw new Error('reminderTimePassed');
    const active = isActive();
    const fresh = !active || replacing;
    const subject = active ? current.calendar_subject : google.subject;
    const call = calendarClient(subject);
    if (replacing && current) {
      // Check the old ID again so recreation cannot orphan an event that was restored elsewhere.
      const found = await call('GET', current.event_id);
      if (![404, 410].includes(found.status) && found.data?.status !== 'cancelled') throw new Error('calendarConflict');
    }
    const proposed = {
      id: current?.id ?? crypto.randomUUID(), trip_id: trip.id, booking_id: booking.id, booking_key: booking.id,
      calendar_subject: subject, event_id: fresh ? newEventId() : current.event_id, event_at: target,
      source_opening_at: booking.opensAt, offsets: [0], state: 'requested',
      event_link: fresh ? '' : current.event_link, event_confirmed: !fresh && current.event_confirmed, last_error: ''
    };
    current = await saveReminder(trip.shared, proposed, current);
    const body = calendarEvent({ eventId: current.event_id, reminderId: current.id,
      title: tf('calendarEventTitle', { title: booking.title }),
      instant: target, bookingUrl: new URL(bookingHref(trip, booking), location.origin).href });
    let event;
    try { event = await writeCalendarEvent(call, current, body); }
    catch (error) {
      const savedEvent = error.event && { event_confirmed: true, event_link: calendarEventLink(error.event.htmlLink) };
      current = await saveReminder(trip.shared, { ...current, ...savedEvent, last_error: errorKey(error) }, current).catch(() => current);
      throw error;
    }
    current = await saveReminder(trip.shared, { ...current, state: 'applied', event_confirmed: true,
      event_link: calendarEventLink(event.htmlLink), last_error: '' }, current);
    missing = false;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!save.disabled) void work(() => submit(missing));
  });
  skip.addEventListener('click', () => work(async () => {
    if (isActive()) {
      const google = await accountForReminder();
      await deleteCalendarEvent(calendarClient(google.subject), current);
      current = await saveReminder(trip.shared, { ...current, state: 'removed', event_confirmed: false, event_link: '', last_error: '' }, current);
      missing = false;
    }
    navigate(bookingHref(trip, booking), { replace: true });
  }));
  refresh();
  void readReminder(trip, booking).then(record => {
    current = record;
    loaded = true;
    missing = isActive() && record.last_error === 'calendarMissing';
    refresh();
  }, showError);
  void calendarIdentity().then(identity => { oauth = identity; }, () => {});
}

export function mountAccountReminders(section, signedIn) {
  const list = section.querySelector('ul');
  const message = section.querySelector('[role=status]');
  const connect = section.querySelector('[data-calendar-connect]');
  let rows = [];
  let oauth;
  let busy = false;
  const connection = section.querySelector('[data-calendar-account]');
  const disconnect = section.querySelector('[data-calendar-disconnect]');

  function renderRows() {
    const connected = calendarAccount();
    connect.hidden = !rows.length;
    connect.disabled = busy;
    connect.textContent = t(connected ? 'calendarChange' : 'calendarConnect');
    disconnect.hidden = !connected;
    disconnect.disabled = busy;
    connection.textContent = connected ? tf('calendarDestination', { email: connected.email }) : '';
    list.innerHTML = rows.map(row => {
      const trip = findTrip(row.trip_id);
      const booking = row.booking_id && trip?.bookings.find(item => item.id === row.booking_id);
      const needsReview = row.state === 'needs_review' || !booking || booking.status !== 'todo' || !sameInstant(booking.opensAt, row.source_opening_at);
      const url = calendarEventLink(row.event_link);
      const canRemove = connected?.subject === row.calendar_subject;
      return `<li><div><b>${e(booking?.title ?? t('reminderUnavailableBooking'))}</b><span class="v">${e(displayTime(row.event_at))}
        ${needsReview ? `<br>${t('reminderNeedsReview')}` : ''}</span></div><div class="item-actions">
        ${url ? `<a class="quiet-link" href="${e(url)}" target="_blank" rel="noopener noreferrer">${t('calendarOpen')}</a>` : ''}
        ${booking?.status === 'todo' && booking.opensAt ? `<a class="quiet-link" href="${reminderHref(trip, booking)}">${t('reminderEditLink')}</a>` : ''}
        <button type="button" data-remove-reminder="${e(row.id)}" ${busy || !canRemove ? 'disabled' : ''}>${t('calendarRemove')}</button>
        </div></li>`;
    }).join('');
  }

  async function work(action) {
    if (busy) return;
    busy = true;
    message.textContent = '';
    renderRows();
    try { await action(); }
    catch (error) { message.textContent = t(errorKey(error)); }
    finally { busy = false; renderRows(); }
  }

  connect.addEventListener('click', () => work(async () => connectCalendar(oauth ??= await calendarIdentity())));
  disconnect.addEventListener('click', () => { disconnectCalendar(); renderRows(); });
  list.addEventListener('click', event => {
    const id = event.target.closest('[data-remove-reminder]')?.dataset.removeReminder;
    const row = rows.find(item => item.id === id);
    if (row && confirm(t('calendarRemovePrompt'))) void work(async () => {
      await deleteCalendarEvent(calendarClient(row.calendar_subject), row);
      await saveReminder(Boolean(row.shared), { ...row, state: 'removed', event_confirmed: false, event_link: '', last_error: '' }, row);
      rows = rows.filter(item => item !== row);
      message.textContent = t('calendarRemoved');
    });
  });
  void remindersForAccount(signedIn).then(async records => {
    rows = records.filter(row => row.state !== 'removed');
    message.textContent = rows.length ? '' : t('noReminders');
    renderRows();
    if (rows.length) { oauth = await calendarIdentity(); renderRows(); }
  }).catch(error => { message.textContent = t(errorKey(error)); });
}
