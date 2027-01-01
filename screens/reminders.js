import { href } from '../router.js';
import { e, findTrip, sheetHead, state, t, tf } from '../ui.js';
import { labels } from '../strings.js';
import { deviceZone, openingTimeText } from '../booking-opening.js';
import { resolveWallTime, wallTimeInZone } from '../zones.js';
import { calendarAccount, calendarClient, calendarIdentity, connectCalendar, disconnectCalendar } from '../calendar.js';
import { calendarEvent, calendarEventLink, deleteCalendarEvent, futureOffsets, reminderPresets, writeCalendarEvent } from '../booking-reminders.js';
import { readReminder, remindersForAccount, saveReminder } from '../reminder-store.js';

export const reminderHref = (trip, booking) => href('reminders', { tripId: trip.id, bookingId: booking.id });
const bookingHref = (trip, booking) => href('booking', { tripId: trip.id, bookingId: booking.id });
const presetName = { 1440: 'reminderOneDay', 10: 'reminderTenMinutes', 0: 'reminderAtOpening' };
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
        <label class="check"><input type="checkbox" name="checkAgain"> ${t('reminderUseCheckTime')}</label>
        <label data-check-time hidden>${t('reminderCheckTime')}<input type="datetime-local" name="checkTime"></label>
        <fieldset class="form-fields"><legend>${t('reminderTimes')}</legend>
          <p class="muted">${t('reminderEventHelp')}</p>
          ${reminderPresets.map(offset => `<label class="check"><input type="checkbox" name="offset" value="${offset}" checked>
            <span><span data-offset-label>${t(presetName[offset])}</span><small class="muted" data-offset-preview="${offset}"></small></span></label>`).join('')}
        </fieldset>
        <p data-reminder-account class="muted" role="status"></p>
        <p data-reminder-status class="muted" role="status"></p>
        <p data-reminder-error class="error" role="alert"></p>
        <div class="item-actions">
          <button type="button" data-calendar-connect disabled>${t('calendarConnect')}</button>
          <button class="primary" type="submit" data-reminder-save disabled>${t('saveReminders')}</button>
        </div>
        <div class="item-actions">
          <a class="quiet-link" data-calendar-open hidden target="_blank" rel="noopener noreferrer">${t('calendarOpen')}</a>
          <button type="button" class="quiet" data-calendar-remove hidden>${t('calendarRemove')}</button>
          <button type="button" class="quiet" data-calendar-recreate hidden>${t('calendarRecreate')}</button>
        </div>
      </form>` : `<p>${t('openingNeededForReminder')}</p>`) + back,
    mount(sheet) {
      if (enabled) mountReminders(sheet.querySelector('[data-reminders]'), trip, booking);
    }
  };
}

function mountReminders(form, trip, booking) {
  const again = form.elements.namedItem('checkAgain');
  const checkTime = form.elements.namedItem('checkTime');
  const offsets = [...form.querySelectorAll('[name=offset]')];
  const connect = form.querySelector('[data-calendar-connect]');
  const save = form.querySelector('[data-reminder-save]');
  const remove = form.querySelector('[data-calendar-remove]');
  const recreate = form.querySelector('[data-calendar-recreate]');
  const link = form.querySelector('[data-calendar-open]');
  const accountLine = form.querySelector('[data-reminder-account]');
  const status = form.querySelector('[data-reminder-status]');
  const errorLine = form.querySelector('[data-reminder-error]');
  let current;
  let oauth;
  let loaded = false;
  let busy = false;
  let missing = false;

  function instant() {
    if (!again.checked) return booking.opensAt;
    const resolved = resolveWallTime(checkTime.value, deviceZone());
    return resolved.status === 'unique' ? resolved.instants[0] : '';
  }

  function refresh() {
    const account = calendarAccount();
    const target = instant();
    const available = futureOffsets(target, reminderPresets);
    const active = current && current.state !== 'removed';
    const review = active && (current.state === 'needs_review' || !sameInstant(current.source_opening_at, booking.opensAt));
    const correctAccount = account && (!active || account.subject === current.calendar_subject);
    const url = active && !missing ? calendarEventLink(current.event_link) : '';
    checkTime.closest('[data-check-time]').hidden = !again.checked;
    again.disabled = checkTime.disabled = busy;
    for (const control of offsets) {
      const offset = Number(control.value);
      control.disabled = busy || !available.includes(offset);
      const hint = control.parentElement.querySelector('[data-offset-preview]');
      if (offset === 0) control.parentElement.querySelector('[data-offset-label]').textContent = t(again.checked ? 'reminderAtCheckTime' : 'reminderAtOpening');
      hint.textContent = target ? ` · ${displayTime(new Date(Date.parse(target) - offset * 60000).toISOString())}${available.includes(offset) ? '' : ` · ${t('reminderElapsed')}`}` : '';
    }
    connect.textContent = t(account ? 'calendarChange' : 'calendarConnect');
    connect.disabled = busy;
    accountLine.textContent = account
      ? [tf('calendarDestination', { email: account.email }), !correctAccount && t('calendarWrongAccount')].filter(Boolean).join(' · ')
      : t('calendarConnectionNeeded');
    save.textContent = t(active && current.event_confirmed ? 'editReminders' : 'saveReminders');
    save.disabled = busy || !loaded || !correctAccount || missing;
    remove.hidden = !active;
    remove.disabled = busy || !correctAccount;
    recreate.hidden = !missing;
    recreate.disabled = busy || !correctAccount;
    link.hidden = !url;
    if (url) link.href = url;
    else link.removeAttribute('href');
    if (review) status.textContent = t('reminderNeedsReview');
    else if (active && current.state === 'applied' && !missing) {
      const times = current.offsets.map(offset => displayTime(new Date(Date.parse(current.event_at) - offset * 60000).toISOString()));
      status.textContent = tf('reminderNotificationsSaved', { times: new Intl.ListFormat(state.locale).format(times) });
    } else status.textContent = current?.state === 'removed' ? t('calendarRemoved') : '';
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

  async function submit(replacing = false) {
    const target = instant();
    const requested = futureOffsets(target, offsets.filter(control => control.checked).map(control => Number(control.value)));
    if (!requested.length) throw new Error('reminderFutureTime');
    const google = calendarAccount();
    if (!google) throw new Error('calendarReconnect');
    const active = current && current.state !== 'removed';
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
      source_opening_at: booking.opensAt, offsets: requested, state: 'requested',
      event_link: fresh ? '' : current.event_link, event_confirmed: !fresh && current.event_confirmed, last_error: ''
    };
    current = await saveReminder(trip.shared, proposed, current);
    const body = calendarEvent({ eventId: current.event_id, reminderId: current.id,
      title: tf(again.checked ? 'calendarCheckTitle' : 'calendarEventTitle', { title: booking.title }),
      instant: target, offsets: requested, bookingUrl: new URL(bookingHref(trip, booking), location.origin).href });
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

  form.addEventListener('change', refresh);
  form.addEventListener('input', refresh);
  connect.addEventListener('click', () => work(async () => connectCalendar(oauth ??= await calendarIdentity())));
  form.addEventListener('submit', event => { event.preventDefault(); void work(() => submit()); });
  recreate.addEventListener('click', () => work(() => submit(true)));
  remove.addEventListener('click', () => {
    if (!confirm(t('calendarRemovePrompt'))) return;
    return work(async () => {
      await deleteCalendarEvent(calendarClient(current.calendar_subject), current);
      current = await saveReminder(trip.shared, { ...current, state: 'removed', event_confirmed: false, event_link: '', last_error: '' }, current);
      missing = false;
    });
  });

  again.checked = Date.parse(booking.opensAt) <= Date.now();
  refresh();
  void readReminder(trip, booking).then(record => {
    current = record;
    loaded = true;
    if (record && record.state !== 'removed') {
      again.checked = !sameInstant(record.event_at, record.source_opening_at) || Date.parse(booking.opensAt) <= Date.now();
      if (again.checked) checkTime.value = wallTimeInZone(record.event_at, deviceZone());
      for (const control of offsets) control.checked = record.offsets.includes(Number(control.value));
      missing = record.last_error === 'calendarMissing';
    }
    refresh();
  }, showError);
  void calendarIdentity().then(identity => { oauth = identity; refresh(); }, showError);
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
