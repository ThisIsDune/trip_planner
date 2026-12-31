// My trips, the New trip sheets and the Who's going sheet (design screens 0, 42–48).
import { id, DEFAULT_CURRENCY } from '../model.js';
import { arrangeTrips, tripStatus } from '../countdown.js';
import { readTripDraft, sameTrips, tripFromDraft } from '../trip-draft.js';
import { tripDays } from '../itinerary.js';
import { href } from '../router.js';
import { state, t, tf, e, dates, dateText, today, avatar, announce, persist, navigate, sheetHead } from '../ui.js';
import { configured } from '../config.js';
import { signIn } from '../auth.js';
import { account, refreshList } from '../sync.js';
import { createTrip, requestId } from '../api.js';
import { importDraft } from '../plan.js';
import { rosterRows } from '../sharing.js';
import { sharedPeople } from './people.js';

// A trip stored only on this device has one traveler: this device's user, as organizer.
const roster = trip => trip.shared
  ? rosterRows(trip.members, account.user?.id).map(person => ({ ...person, name: person.self ? t('you') : person.name || t('traveler') }))
  : [{ name: t('you'), role: 'organizer', self: true, userId: account.user?.id }];
const signedIn = () => account.status === 'signedIn';

function statusLabel(trip) {
  const status = tripStatus(trip, today());
  return status.kind === 'days' ? tf('daysToGo', { n: status.days }) : t(status.kind);
}

const photo = trip => trip.image ? ` style="background-image:linear-gradient(#0000 35%, #143e30d9), url('${encodeURI(trip.image)}')"` : '';
const avatars = trip => `<span class="avatars">${roster(trip).slice(0, 5).map(person => avatar(person)).join('')}</span>`;
// Once signed in, trips that aren't shared are labelled, so it's clear who can see them.
const deviceTag = trip => !trip.shared && signedIn() ? `<span class="tag">${t('onThisDevice')}</span>` : '';

function featuredCard(trip) {
  return `<article class="featured">
    <div class="featured-photo${trip.image ? ' has-photo' : ''}"${photo(trip)}>
      <span class="countdown lime">${e(statusLabel(trip))}</span>
      <h2 class="display">${e(trip.title)}</h2>
      <p>${e([dates(trip), trip.destination].filter(Boolean).join('  /  '))}</p>
      <a class="pill lime" href="${href('itinerary', { tripId: trip.id })}">${t('openItinerary')} <span aria-hidden="true">→</span></a>
    </div>
    <a class="going" href="${href('people', { tripId: trip.id })}" aria-label="${e(t('whosGoing') + ' · ' + trip.title)}">
      <span>${t('whosGoing')}</span>${deviceTag(trip)}${avatars(trip)}<span class="plus" aria-hidden="true">+</span></a>
  </article>`;
}

function tripRow(trip) {
  return `<li class="trip-row">
    <span class="thumb${trip.image ? ' has-photo' : ''}"${photo(trip)} aria-hidden="true">${trip.image ? '' : e([...trip.title][0] ?? '')}</span>
    <div class="trip-row-body">
      <div class="trip-row-head"><a class="trip-row-title" href="${href('itinerary', { tripId: trip.id })}">${e(trip.title)}</a><span class="countdown">${e(statusLabel(trip))}</span></div>
      <p class="muted">${e(dates(trip))}</p>
      <a class="going compact" href="${href('people', { tripId: trip.id })}" aria-label="${e(t('whosGoing') + ' · ' + trip.title)}"><span class="muted">${t('going')}</span>${deviceTag(trip)}${avatars(trip)}<span class="plus" aria-hidden="true">+</span></a>
    </div>
  </li>`;
}

export function home() {
  const { featured, others } = arrangeTrips(state.trips, today());
  const upcoming = others.filter(trip => trip.end >= today());
  const past = others.filter(trip => trip.end < today());
  const list = (heading, trips) => trips.length ? `<h2 class="list-heading">${t(heading)}</h2><ul class="trip-list">${trips.map(tripRow).join('')}</ul>` : '';
  const invite = configured() && (account.status === 'signedOut' || account.status === 'unavailable')
    ? `<section class="explainer sign-in-card"><h2>${t('shareTrips')}</h2><p>${t('shareTripsHelp')}</p>
        <button type="button" class="lime" data-sign-in>${t('signInGoogle')}</button></section>` : '';
  return `<div class="page-head"><h1 class="display">${t('trips')}</h1><a class="pill primary" href="${href('new')}">+ ${t('newTrip')}</a></div>
    ${invite}${featured ? featuredCard(featured) : ''}
    ${list(featured ? 'moreUpcoming' : 'upcomingTrips', upcoming)}${list('pastTrips', past)}
    ${state.trips.length ? '' : `<div class="empty hub-empty"><h2>${t('emptyTrips')}</h2><p>${t('startTrip')}</p></div>`}`;
}


function chooser() {
  const option = (name, title, help) => `<a class="option-card" href="${href(name)}" data-replace><span><strong>${t(title)}</strong><span class="muted">${t(help)}</span></span><span aria-hidden="true">→</span></a>`;
  return { html: sheetHead(t('createATrip'), t('howStart')) + option('scratch', 'startScratch', 'startScratchHelp') + option('import', 'importItinerary', 'importItineraryHelp') };
}

// Signed in, a new trip is created on the server and can be shared. The request ID stays the same for every retry
// from this form, so a lost response can't create the trip twice (§4.1).
function scratch() {
  const day = today();
  const request = requestId();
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
        if (state.busy) return;
        state.busy = true;
        try {
          let tripId;
          if (signedIn()) {
            tripId = await createTrip(request, { title: values.title.trim(), destination: values.destination.trim(), start: values.start, end: values.end });
            await refreshList();
          } else {
            const trip = { id: id(), title: values.title.trim(), destination: values.destination.trim(), start: values.start, end: values.end,
              currency: DEFAULT_CURRENCY, budget: null, stops: [], bookings: [], expenses: [] };
            await persist(trip);
            tripId = trip.id;
          }
          navigate(href('itinerary', { tripId }), { replace: true });
          announce(t('saved'));
        } catch (cause) { error.textContent = t(cause.code ?? 'saveError'); }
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
    // Importing the same draft twice is usually a retry: offer the trip that already exists first.
    const existing = sameTrips(state.trips, staged)[0];
    const actions = existing
      ? `<section class="explainer" role="status"><h3>${t('alreadyImported')}</h3><p>${e(tf('alreadyImportedHelp', { title: existing.title }))}</p></section>
        <div class="stack"><a class="pill primary wide" href="${href('itinerary', { tripId: existing.id })}">${t('openExistingTrip')}</a>
        <button type="button" class="mist wide" data-action="create-imported">${t('createAnotherCopy')}</button><button type="button" class="mist wide" data-action="edit-draft">${t('back')}</button></div>`
      : `<div class="stack"><button type="button" class="primary wide" data-action="create-imported">${t('createTrip')}</button><button type="button" class="mist wide" data-action="edit-draft">${t('back')}</button></div>`;
    return {
      html: sheetHead(t('previewImported')) + draftPreview(staged) + `<p class="error" role="alert"></p>${actions}`,
      mount(sheet) {
        sheet.querySelector('[data-action="edit-draft"]').addEventListener('click', () => { staged = { ...staged, editing: true }; navigate(href('import'), { replace: true }); });
        sheet.querySelector('[data-action="create-imported"]').addEventListener('click', async () => {
          if (state.busy) return;
          state.busy = true;
          const { source, editing, request, ...draft } = staged;
          try {
            let tripId;
            if (signedIn()) {
              // One request ID per reviewed draft, so a retry after a lost response can't create the trip twice.
              tripId = await importDraft(request, draft);
              await refreshList();
            } else {
              const trip = tripFromDraft(draft);
              await persist(trip);
              tripId = trip.id;
            }
            staged = null;
            navigate(href('itinerary', { tripId }), { replace: true });
            announce(t('saved'));
          } catch (cause) { sheet.querySelector('.error').textContent = t(cause.code ?? 'saveError'); }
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
        try { staged = { ...readTripDraft(source.value), source: source.value, request: requestId() }; }
        catch (cause) { error.textContent = tf('tripDraftInvalid', { field: cause.message }); return; }
        navigate(href('import'), { replace: true });
      });
    }
  };
}

function people(route) {
  const trip = state.trips.find(item => item.id === route.params.tripId);
  if (!trip) return null;
  if (trip.shared) return sharedPeople(trip);
  return {
    html: sheetHead(t('whosGoing'), e(trip.title)) + `<ul class="roster">${roster(trip).map(person =>
      `<li>${avatar(person)}<strong>${e(person.name)}</strong><span class="muted">${t(person.role)}</span></li>`).join('')}</ul>
      <section class="invite"><h3>${t('inviteTraveler')}</h3>
      <button type="button" class="primary wide" disabled aria-describedby="invite-later">${t('copyInvite')}</button>
      <p class="muted" id="invite-later">${t(signedIn() ? 'deviceTripInvite' : 'inviteLater')}</p></section>`
  };
}

// Sheets with forms keep their input when a background refresh re-renders the page.
const formSheet = view => view && { ...view, static: true };

export function sheet(route) {
  if (route.sheet === 'people') return people(route);
  return formSheet({ new: chooser, scratch, import: importSheet }[route.sheet]?.(route) ?? null);
}

export function mountHome(root) {
  root.querySelector('[data-sign-in]')?.addEventListener('click', () => signIn('/').catch(() => announce(t('authFailed'))));
}
