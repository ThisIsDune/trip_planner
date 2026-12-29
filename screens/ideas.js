// Idea Hub with combinable city and day filters (design screens 24, 26–36).
// Phase 1 bridge: ideas are the trip's undated stops; suggested dates arrive with the Idea model in Phase 3.
import { ideas, tripDays } from '../itinerary.js';
import { href } from '../router.js';
import { t, e, dayOfMonth, dayText } from '../ui.js';
import { editStop } from '../editors.js';

const norm = value => value?.trim().toLowerCase() ?? '';

function cities(trip) {
  const seen = new Map();
  for (const stop of [...trip.stops].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))) {
    const city = stop.city?.trim();
    if (city && !seen.has(norm(city))) seen.set(norm(city), city);
  }
  return [...seen.values()];
}

export function ideasView(trip, route) {
  const days = tripDays(trip);
  const city = cities(trip).find(item => norm(item) === norm(route.query.city)) ?? '';
  const day = route.query.day === 'any' || days.includes(route.query.day) ? route.query.day : '';
  const link = (query, label, current, extra = '') => `<a class="chip${extra}" href="${href('ideas', { tripId: trip.id }, { city, day, ...query })}" data-replace ${current ? 'aria-current="true"' : ''}>${label}</a>`;
  const cityChips = [link({ city: '' }, t('allCities'), !city), ...cities(trip).map(item => link({ city: item }, e(item), item === city))].join('');
  const dayChips = [link({ day: '' }, t('all'), !day, ' round'),
    ...days.map(value => `<a class="chip round" href="${href('ideas', { tripId: trip.id }, { city, day: value })}" data-replace ${value === day ? 'aria-current="true"' : ''} aria-label="${e(dayText(value))}">${e(dayOfMonth(value))}</a>`),
    link({ day: 'any' }, t('any'), day === 'any', ' round')].join('');
  const all = ideas(trip);
  // Without suggested dates every idea is "Any day", so a specific day matches none yet.
  const inCity = idea => !city || norm(idea.city) === norm(city);
  const shown = day === '' || day === 'any' ? all.filter(inCity) : [];
  const cards = shown.map(idea => `<li class="idea-card"><div><strong>${e(idea.title)}</strong>
      <span class="muted">${e([idea.city, t('anyDay')].filter(Boolean).join('  /  '))}</span></div>
      <button type="button" class="mist" data-action="schedule-idea" data-id="${e(idea.id)}">${t('addToDay')}</button></li>`).join('');
  const empty = all.length
    ? `<div class="empty-state"><h2>${t('noIdeasDay')}</h2><a class="pill primary" href="${href('ideas', { tripId: trip.id })}" data-replace>${t('browseAllDays')}</a></div>`
    : `<div class="empty-state"><h2>${t('noIdeas')}</h2><p class="muted">${t('noIdeasHelp')}</p></div>`;
  return {
    html: `<div class="page-head"><h1>${t('ideaHub')}</h1><button type="button" class="pill primary content-edit" data-action="new-idea">+ ${t('addIdea')}</button></div>
      <p class="muted subhead">${t('ideaSubtitle')}</p>
      <nav class="chips" aria-label="${t('city')}">${cityChips}</nav>
      <nav class="chips days" aria-label="${t('date')}">${dayChips}</nav>
      ${cards ? `<ul class="idea-list">${cards}</ul>` : empty}`
  };
}

export const actions = {
  'new-idea': trip => editStop(trip, '', ''),
  'schedule-idea': (trip, id) => editStop(trip, id)
};
