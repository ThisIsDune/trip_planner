// The booking sheet for flights, trains, ferries, stays and car rentals (itinerary band design, "Details: 2. Journey").
// The journey is shared; the confirmation and ticket rows belong to whoever opens it.
import { href } from '../router.js';
import { state, t, tf, e, dateText, formatTime, announce, sheetHead, closeSheet, render, avatar } from '../ui.js';
import { editBooking } from '../editors.js';
import { canEditContent } from '../sharing.js';
import { attachFiles, deleteBooking, leaveBooking } from '../plan.js';
import { prepareFile } from '../files.js';
import { account } from '../sync.js';
import { bandItems } from '../band.js';
import { durationText, flightMinutes } from '../times.js';
import { codeFor, isJourney, journeyTitle, myFile, myMemberId, personalFile, sheetButtons, travelersOf } from '../travelers.js';
import { saving } from './stop.js';
import { fileState, loadPinned, openFileLink, resetStaged, stagedFor } from './bookings.js';

const accept = '.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,application/pdf,image/png,image/jpeg,image/webp,image/heic';
const withoutColon = text => text.replace(/[:：]\s*$/, '');
const fieldRow = (label, value, aside = '') => `<li><div><b>${label}</b>${value ? `<span class="v">${value}</span>` : ''}</div>${aside}</li>`;
const ticketHref = (trip, file) => href('ticket', { tripId: trip.id, fileId: file.id });

const kindWord = booking => t(booking.kind + 'Word');
const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// One end of the journey: a label, a large line and a small line.
function end(booking, side) {
  const start = side === 'start';
  const date = start ? booking.bookingStart : booking.bookingEnd;
  const time = (start ? booking.bookingStartTime : booking.bookingEndTime) ?? '';
  const dateLine = date ? dateText(date) : '';
  if (booking.kind === 'flight') {
    return { label: withoutColon(t(start ? 'bandDeparts' : 'bandLands')), big: (start ? booking.from : booking.to) || '–',
      sub: [time && formatTime(time), dateLine].filter(Boolean).join(', ') };
  }
  const label = booking.kind === 'car_rental' ? t(start ? 'startLabelCar' : 'endLabelCar')
    : isJourney(booking) ? withoutColon(t(start ? 'bandDeparts' : 'bandArrives')) : t(start ? 'checkIn' : 'checkOut');
  const place = isJourney(booking) ? (start ? booking.from : booking.to) : dateLine;
  return { label, big: time ? formatTime(time) : '–', sub: place ?? '' };
}

function between(booking) {
  if (booking.kind === 'flight') {
    const minutes = flightMinutes({ from: booking.from, to: booking.to, startDate: booking.bookingStart, startTime: booking.bookingStartTime,
      endDate: booking.bookingEnd, endTime: booking.bookingEndTime });
    return minutes == null || minutes < 0 ? '' : durationText(minutes, state.locale);
  }
  if (isJourney(booking) || !booking.bookingStart || !booking.bookingEnd) return '';
  const n = dayCount(booking.bookingStart, booking.bookingEnd);
  return n > 0 ? tf(booking.kind === 'car_rental' ? 'daysN' : 'nightsN', { n }) : '';
}

function journeyBlock(booking) {
  const [a, b] = [end(booking, 'start'), end(booking, 'end')];
  const side = x => `<div class="end"><span class="lbl">${e(x.label)}</span><span class="big">${e(x.big)}</span><span class="sub">${e(x.sub)}</span></div>`;
  const span = between(booking);
  return `<div class="journey">${side(a)}<div class="mid">${span ? `<span>${e(span)}</span>` : ''}<i></i></div>${side(b)}</div>
    ${!isJourney(booking) && booking.city ? `<p class="fine place-line">📍 ${e(booking.city)}</p>` : ''}`;
}

function bookingFaces(trip, ids, myId) {
  const faces = ids.map(id => {
    const mine = id === myId;
    const face = avatar(mine ? account.user?.user_metadata?.full_name || t('you') : trip.members.find(member => member.id === id)?.name);
    return mine ? `<span class="face-me">${face}</span>` : face;
  }).join('');
  return `<span class="avatars">${faces}</span>`;
}

export function journeySheet(trip, booking) {
  const myId = myMemberId(trip, account.user?.id);
  const journey = isJourney(booking);
  const kind = kindWord(booking);
  const on = !trip.shared || travelersOf(trip, booking).includes(myId);
  const buttons = sheetButtons(trip, booking, myId);
  const nameOf = id => id === myId ? t('you') : trip.members.find(member => member.id === id)?.name || t('traveler');
  const who = travelersOf(trip, booking);
  const mine = myFile(trip, booking, myId);
  const pending = stagedFor(booking);
  const passLabel = booking.kind === 'flight' ? 'yourBoardingPass' : 'yourTicket';
  const rows = [];
  if (trip.shared && who.length) {
    rows.push(fieldRow(t(booking.category === 'stay' ? 'partySize' : 'whoOnIt'), e(who.map(nameOf).join(state.locale === 'en' ? ', ' : '、')), bookingFaces(trip, who, myId)));
  }
  if (journey && trip.shared && !on) {
    const own = bandItems(trip, booking.bookingStart ?? '', myId).find(item => item.mine && item.booking.id !== booking.id)?.booking;
    rows.push(fieldRow(t('notOnThis').replace('{kind}', kind), own ? e(tf('yourOwnJourney', { title: journeyTitle(own) || own.title })) : '',
      own ? `<a class="quiet-link" href="${href('booking', { tripId: trip.id, bookingId: own.id })}">${t('viewLink')}</a>` : ''));
  }
  if (on) {
    const code = codeFor(trip, booking, myId);
    const value = [code, booking.provider].filter(Boolean).join('  /  ');
    if (value) rows.push(fieldRow(t(journey ? 'yourConfirmation' : 'confirmation'), e(value),
      code ? `<button type="button" class="quiet" data-copy="${e(code)}">${t('copyCode')}</button>` : ''));
    if (journey) {
      rows.push(fieldRow(t(passLabel), e(mine ? fileState(trip, mine) : t('notAddedYet'))));
      pending.forEach((file, index) => rows.push(fieldRow(e(file.name), e(t('readyToSave')),
        `<button type="button" class="quiet" data-unstage="${index}" aria-label="${e(t('removeFile') + ' · ' + file.name)}">${t('unstage')}</button>`)));
    }
  }
  if (journey && trip.shared && on) {
    const others = who.filter(id => id !== myId);
    if (others.length) {
      const lines = others.map(id => {
        const file = personalFile(booking, id);
        return `<span class="v">${e(tf(file ? 'otherSaved' : 'otherMissing', { name: nameOf(id) }))}${file ? ` <a class="quiet-link" href="${ticketHref(trip, file)}">${t('openLink')}</a>` : ''}</span>`;
      }).join('');
      rows.push(`<li><div><b>${e(t('othersOnThis').replace('{kind}', kind))}</b>${lines}</div></li>`);
    }
  }
  if (!journey) booking.files.forEach(file => rows.push(fieldRow(e(file.name), e(fileState(trip, file)), openFileLink(trip, file))));
  if (booking.notes) rows.push(fieldRow(t('notes'), e(booking.notes)));

  const shared = booking.files[0];
  const primary = pending.length ? `<button type="button" class="pill primary wide content-edit" data-save-files>${t('saveFiles')}</button>`
    : buttons.primary === 'openPass' ? `<a class="pill primary wide" href="${ticketHref(trip, mine)}">${t(booking.kind === 'flight' ? 'openBoardingPass' : 'openTicket')}</a>`
    : buttons.primary === 'attachPass' ? `<label class="pill primary wide file-pick content-edit">${t(booking.kind === 'flight' ? 'attachYourPass' : 'attachYourTicket')}<input type="file" accept="${accept}" data-attach></label>`
    : buttons.primary === 'openFile' ? `<a class="pill primary wide" href="${ticketHref(trip, shared)}">${e(tf('openNamed', { name: shared.name }))}</a>`
    : '';
  const second = buttons.secondary === 'removeMe' ? `<button type="button" class="pill mist wide danger-text content-edit" data-booking-leave>${t('removeMe')}</button>`
    : buttons.secondary === 'delete' ? `<button type="button" class="pill mist wide danger-text content-edit" data-booking-delete>${t('remove')}</button>` : '';
  const edit = buttons.edit ? `<button type="button" class="pill mist wide content-edit" data-booking-edit>${t('edit')}</button>` : '';
  const note = journey ? (trip.shared ? `<p class="muted">${e(tf('personalVisibility', { kind }))}</p>` : '')
    : trip.shared ? `<p class="muted content-edit">${t('sharedWithTravelers')}</p>` : '';

  return {
    html: sheetHead(e(journeyTitle(booking) || booking.title), e(booking.provider || t(booking.category))) + journeyBlock(booking)
      + `<ul class="field-rows">${rows.join('')}</ul>${note}<p class="error" role="alert"></p>
      <div class="stack">${primary}<div class="duo">${edit}${second}</div></div>`,
    mount(sheet) {
      loadPinned(trip);
      const editable = () => canEditContent(trip, 'bookings');
      const error = sheet.querySelector('.error');
      sheet.querySelector('[data-copy]')?.addEventListener('click', async event => {
        try { await navigator.clipboard.writeText(event.currentTarget.dataset.copy); announce(t('codeCopied')); } catch { /* the code is on screen to copy by hand */ }
      });
      sheet.querySelector('[data-booking-edit]')?.addEventListener('click', () => { if (editable()) editBooking(trip, booking.id); });
      sheet.querySelector('[data-booking-leave]')?.addEventListener('click', async () => {
        if (!editable() || !confirm(tf('leaveBookingPrompt', { booking: booking.title }))) return;
        let done = false;
        await saving(sheet, async () => { await leaveBooking(trip, booking, myId); done = true; });
        if (!done) return;
        resetStaged();
        announce(t('removedFromBooking'));
        if (!closeSheet()) render();
      });
      sheet.querySelector('[data-booking-delete]')?.addEventListener('click', async () => {
        if (!editable() || !confirm(tf('deleteBookingPrompt', { booking: booking.title }))) return;
        let done = false;
        await saving(sheet, async () => { await deleteBooking(trip, booking); done = true; });
        if (!done) return;
        resetStaged();
        announce(t('bookingDeleted'));
        if (!closeSheet()) render();
      });
      // Choosing checks the file at once, so a wrong file is refused before Save; a new choice replaces the staged one.
      const input = sheet.querySelector('[data-attach]');
      input?.addEventListener('change', async () => {
        const chosen = input.files[0];
        input.value = '';
        if (!buttons.primary || !editable() || !chosen) return;
        error.textContent = '';
        let message = '';
        try { pending.splice(0, pending.length, await prepareFile(chosen)); } catch (cause) { message = t(cause.message); }
        render();
        if (message) document.querySelector('#sheet .error').textContent = message;
      });
      sheet.querySelectorAll('[data-unstage]').forEach(control => control.addEventListener('click', () => {
        pending.splice(Number(control.dataset.unstage), 1);
        render();
      }));
      sheet.querySelector('[data-save-files]')?.addEventListener('click', async () => {
        if (!editable() || !pending.length) return;
        let done = false;
        await saving(sheet, async () => {
          announce(t('uploading'));
          await attachFiles(trip, booking, [...pending], { memberId: myId });
          done = true;
        });
        if (!done) return;
        resetStaged();
        announce(t('attached'));
        if (!closeSheet()) render();
      });
    }
  };
}
