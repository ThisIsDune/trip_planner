// My trips, the New trip sheets and the Who's going sheet (design screens 0, 42–48).
import { id } from '../model.js';
import { arrangeTrips, tripStatus } from '../countdown.js';
import { readTripDraft, tripFromDraft } from '../trip-draft.js';
import { tripDays } from '../itinerary.js';
import { href } from '../router.js';
import { state, t, tf, e, dates, dateText, today, avatar, announce, persist, navigate } from '../ui.js';

// Until accounts arrive (Phase 2) every local trip has one traveler: this device's user, as organizer.
const roster = () => [{ name: t('you'), role: 'organizer', self: true }];

function statusLabel(trip) {
  const status = tripStatus(trip, today());
  return status.kind === 'days' ? tf('daysToGo', { n: status.days }) : t(status.kind);
}

const photo = trip => trip.image ? ` style="background-image:linear-gradient(#0000 35%, #143e30d9), url('${encodeURI(trip.image)}')"` : '';
const avatars = () => `<span class="avatars">${roster().map(person => avatar(person.name)).join('')}</span>`;

function featuredCard(trip) {
  return `<article class="featured">
    <div class="featured-photo${trip.image ? ' has-photo' : ''}"${photo(trip)}>
      <span class="countdown lime">${e(statusLabel(trip))}</span>
      <h2 class="display">${e(trip.title)}</h2>
      <p>${e([dates(trip), trip.destination].filter(Boolean).join('  /  '))}</p>
      <a class="pill lime" href="${href('itinerary', { tripId: trip.id })}">${t('openItinerary')} <span aria-hidden="true">→</span></a>
    </div>
    <a class="going" href="${href('people', { tripId: trip.id })}" aria-label="${e(t('whosGoing') + ' · ' + trip.title)}">
      <span>${t('whosGoing')}</span>${avatars()}<span class="plus" aria-hidden="true">+</span></a>
  </article>`;
}

function tripRow(trip) {
  return `<li class="trip-row">
    <span class="thumb${trip.image ? ' has-photo' : ''}"${photo(trip)} aria-hidden="true">${trip.image ? '' : e([...trip.title][0] ?? '')}</span>
    <div class="trip-row-body">
      <div class="trip-row-head"><a class="trip-row-title" href="${href('itinerary', { tripId: trip.id })}">${e(trip.title)}</a><span class="countdown">${e(statusLabel(trip))}</span></div>
      <p class="muted">${e(dates(trip))}</p>
      <a class="going compact" href="${href('people', { tripId: trip.id })}" aria-label="${e(t('whosGoing') + ' · ' + trip.title)}"><span class="muted">${t('going')}</span>${avatars()}<span class="plus" aria-hidden="true">+</span></a>
    </div>
  </li>`;
}

export function home() {
  const { featured, others } = arrangeTrips(state.trips, today());
  const upcoming = others.filter(trip => trip.end >= today());
  const past = others.filter(trip => trip.end < today());
  const list = (heading, trips) => trips.length ? `<h2 class="list-heading">${t(heading)}</h2><ul class="trip-list">${trips.map(tripRow).join('')}</ul>` : '';
  return `<div class="page-head"><h1 class="display">${t('trips')}</h1><a class="pill primary" href="${href('new')}">+ ${t('newTrip')}</a></div>
    ${featured ? featuredCard(featured) : ''}
    ${list(featured ? 'moreUpcoming' : 'upcomingTrips', upcoming)}${list('pastTrips', past)}
    ${state.trips.length ? '' : `<div class="empty hub-empty"><h2>${t('emptyTrips')}</h2><p>${t('startTrip')}</p></div>`}`;
}

const sheetHead = (title, subtitle = '') => `<div class="sheet-head"><div><h2 id="sheet-title">${title}</h2>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div>
  <button type="button" class="icon-button" data-action="close-sheet" aria-label="${t('close')}">×</button></div>`;

function chooser() {
  const option = (name, title, help) => `<a class="option-card" href="${href(name)}" data-replace><span><strong>${t(title)}</strong><span class="muted">${t(help)}</span></span><span aria-hidden="true">→</span></a>`;
  return { html: sheetHead(t('createATrip'), t('howStart')) + option('scratch', 'startScratch', 'startScratchHelp') + option('import', 'importItinerary', 'importItineraryHelp') };
}

function scratch() {
  const day = today();
  return {
    html: sheetHead(t('startScratch')) + `<form class="form-fields" novalidate>
      <label>${t('tripName')}<input name="title" required maxlength="120" autocomplete="off"></label>
      <label>${t('destination')}<input name="destination" maxlength="150"></label>
      <fieldset class="field-row"><legend>${t('dates')}</legend>
        <label>${t('start')}<input name="start" type="date" required value="${day}"></label>
        <label>${t('end')}<input name="end" type="date" required value="${day}"></label></fieldset>
      <p class="error" role="alert"></p>
      <div class="stack"><button class="primary wide" type="submit">${t('createTrip')}</button><a class="pill mist wide" href="${href('new')}" data-replace>${t('back')}</a></div>
    </form>`,
    mount(sheet) {
      const form = sheet.querySelector('form');
      const { start, end } = form.elements;
      start.addEventListener('change', () => { if (start.value > end.value) end.value = start.value; });
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        const error = form.querySelector('.error');
        if (!values.title.trim()) { error.textContent = t('invalidName'); form.elements.title.focus(); return; }
        if (!values.start || !values.end || values.end < values.start) { error.textContent = t('dateError'); return; }
        const trip = { id: id(), title: values.title.trim(), destination: values.destination.trim(), start: values.start, end: values.end,
          currency: 'USD', budget: null, stops: [], bookings: [], expenses: [] };
        if (state.busy) return;
        state.busy = true;
        try {
          await persist(trip);
          navigate(href('itinerary', { tripId: trip.id }), { replace: true });
          announce(t('saved'));
        } catch { error.textContent = t('saveError'); }
        finally { state.busy = false; }
      });
    }
  };
}

let staged = null; // Reviewed draft waiting for confirmation; cleared when the sheet closes.
export const resetImport = () => { staged = null; };

function draftPreview(draft) {
  const dated = draft.stops.filter(stop => stop.date);
  const undated = draft.stops.filter(stop => !stop.date);
  const cities = new Set(dated.map(stop => stop.city?.trim().toLowerCase()).filter(Boolean));
  const row = (title, detail, aside) => `<li><div><strong>${title}</strong>${detail ? `<span class="muted">${detail}</span>` : ''}</div>${aside ? `<span class="aside">${aside}</span>` : ''}</li>`;
  return `<ul class="field-rows">
    ${row(e(draft.title), e(dates(draft)))}
    ${row(t('dailyItinerary'), e(tf('daysCities', { days: tripDays(draft).length, cities: cities.size })), e(tf('stopCount', { n: dated.length })))}
    ${undated.length ? row(t('unscheduled'), e(undated.map(stop => stop.title).join(', ')), e(tf('ideaCount', { n: undated.length }))) : ''}
    ${draft.bookingTasks.map(task => row(e(task.title), e([task.bookingStart, task.bookingEnd].filter(Boolean).map(dateText).join(' – ')), t('todo'))).join('')}
  </ul>
  <div class="explainer"><h3>${t('readyToCreate')}</h3><p>${t('readyToCreateHelp')}</p></div>`;
}

function importSheet() {
  if (staged) {
    return {
      html: sheetHead(t('previewImported')) + draftPreview(staged) + `<p class="error" role="alert"></p>
        <div class="stack"><button type="button" class="primary wide" data-action="create-imported">${t('createTrip')}</button><button type="button" class="mist wide" data-action="edit-draft">${t('back')}</button></div>`,
      mount(sheet) {
        sheet.querySelector('[data-action="edit-draft"]').addEventListener('click', () => { staged = { ...staged, editing: true }; navigate(href('import'), { replace: true }); });
        sheet.querySelector('[data-action="create-imported"]').addEventListener('click', async () => {
          if (state.busy) return;
          state.busy = true;
          const { source, editing, ...draft } = staged;
          const trip = tripFromDraft(draft);
          try {
            await persist(trip);
            staged = null;
            navigate(href('itinerary', { tripId: trip.id }), { replace: true });
            announce(t('saved'));
          } catch { sheet.querySelector('.error').textContent = t('saveError'); }
          finally { state.busy = false; }
        });
      }
    };
  }
  return {
    html: sheetHead(t('importItinerary')) + `<form class="form-fields">
      <label>${t('pasteDraft')}<textarea name="draft" rows="6" maxlength="2000000" required spellcheck="false"></textarea></label>
      <label>${t('chooseJson')}<input type="file" accept=".json,application/json,text/plain"></label>
      <p class="muted">${t('tripDraftHelp')}</p>
      <p class="error" role="alert"></p>
      <div class="stack"><button class="primary wide" type="submit">${t('previewTrip')}</button><a class="pill mist wide" href="${href('new')}" data-replace>${t('back')}</a></div>
    </form>`,
    mount(sheet) {
      const form = sheet.querySelector('form');
      const source = form.elements.namedItem('draft');
      const file = form.querySelector('[type="file"]');
      const error = form.querySelector('.error');
      if (staged?.editing) source.value = staged.source;
      file.addEventListener('change', async () => {
        const selected = file.files[0];
        if (!selected) return;
        error.textContent = '';
        if (selected.size > 2000000) { error.textContent = t('tripDraftTooLarge'); return; }
        try { source.value = await selected.text(); } catch { error.textContent = t('tripDraftFileError'); }
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        try { staged = { ...readTripDraft(source.value), source: source.value }; }
        catch (cause) { error.textContent = tf('tripDraftInvalid', { field: cause.message }); return; }
        navigate(href('import'), { replace: true });
      });
    }
  };
}

function people(route) {
  const trip = state.trips.find(item => item.id === route.params.tripId);
  if (!trip) return null;
  return {
    html: sheetHead(t('whosGoing'), e(trip.title)) + `<ul class="roster">${roster().map(person =>
      `<li>${avatar(person.name)}<strong>${e(person.name)}</strong><span class="muted">${t(person.role)}</span></li>`).join('')}</ul>
      <section class="invite"><h3>${t('inviteTraveler')}</h3>
      <button type="button" class="primary wide" disabled aria-describedby="invite-later">${t('copyInvite')}</button>
      <p class="muted" id="invite-later">${t('inviteLater')}</p></section>`
  };
}

export function sheet(route) {
  return { new: chooser, scratch, import: importSheet, people }[route.sheet]?.(route) ?? null;
}
