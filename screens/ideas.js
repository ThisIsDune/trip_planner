// Idea Hub with combinable city and day filters, Save an idea and Choose a day (design screens 24, 26–36; §5.3, §6.3).
import { cities, dayContext, dayStops, filterIdeas, findIdea, ideaDay, ideas, norm, tripDays } from '../itinerary.js';
import { href } from '../router.js';
import { state, t, tf, e, dayOfMonth, dayText, weekday, formatTime, announce, navigate, sheetHead } from '../ui.js';
import { canEditContent } from '../sharing.js';
import { saveIdea, scheduleIdea } from '../plan.js';
import { editIdea } from '../editors.js';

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
  const shown = filterIdeas(all, { city, day });
  const cards = shown.map(idea => `<li class="idea-card"><button type="button" class="idea-body" data-action="idea" data-id="${e(idea.id)}"><strong>${e(idea.title)}</strong>
      <span class="muted">${e([idea.city, ideaDay(idea) ? dayText(ideaDay(idea)) : t('anyDay')].filter(Boolean).join('  /  '))}</span></button>
      <a class="pill mist plan-edit" href="${href('scheduleIdea', { tripId: trip.id, ideaId: idea.id })}">${t('addToDay')}</a></li>`).join('');
  const empty = all.length
    ? `<div class="empty-state"><h2>${t('noIdeasDay')}</h2><a class="pill primary" href="${href('ideas', { tripId: trip.id })}" data-replace>${t('browseAllDays')}</a></div>`
    : `<div class="empty-state"><h2>${t('noIdeas')}</h2><p class="muted">${t('noIdeasHelp')}</p></div>`;
  return {
    html: `<div class="page-head"><h1>${t('ideaHub')}</h1><a class="pill primary plan-edit" href="${href('newIdea', { tripId: trip.id }, { city, day: days.includes(day) ? day : '' })}">+ ${t('addIdea')}</a></div>
      <p class="muted subhead">${t('ideaSubtitle')}</p>
      <nav class="chips" aria-label="${t('city')}">${cityChips}</nav>
      <nav class="chips days" aria-label="${t('date')}">${dayChips}</nav>
      ${cards ? `<ul class="idea-list">${cards}</ul>` : empty}`
  };
}

async function saving(sheet, task) {
  if (state.busy) return;
  state.busy = true;
  const error = sheet.querySelector('.error');
  const controls = [...sheet.querySelectorAll('button, input, select, textarea')].filter(control => !control.disabled);
  controls.forEach(control => { control.disabled = true; });
  try { await task(); }
  catch (cause) { error.textContent = t(cause.code ?? cause.message ?? 'saveError'); }
  finally { controls.forEach(control => { control.disabled = false; }); state.busy = false; }
}

// Save an idea (design screen 30): activity, city, possible day, note.
function newIdea(trip, route) {
  const days = tripDays(trip);
  const known = cities(trip);
  return {
    html: sheetHead(t('saveIdea')) + `<form class="form-fields" novalidate>
      <label>${t('activity')}<input name="title" required maxlength="120" autocomplete="off"></label>
      <label>${t('city')}<input name="city" maxlength="150" list="idea-cities" value="${e(route.query.city ?? '')}"></label>
      <datalist id="idea-cities">${known.map(city => `<option value="${e(city)}"></option>`).join('')}</datalist>
      <label>${t('possibleDay')}<select name="suggested"><option value="">${t('anyDay')}</option>
        ${days.map(day => `<option value="${day}" ${day === route.query.day ? 'selected' : ''}>${e(dayText(day))}</option>`).join('')}</select></label>
      <label>${t('notes')}<textarea name="notes" maxlength="4000"></textarea></label>
      <section class="explainer"><h3>${t('keepItTentative')}</h3><p>${t('keepTentative')}</p></section>
      <p class="error" role="alert"></p>
      <button class="primary wide" type="submit">${t('saveIdea')}</button>
    </form>`,
    static: true,
    mount(sheet) {
      const form = sheet.querySelector('form');
      form.addEventListener('submit', event => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        if (!values.title.trim()) { sheet.querySelector('.error').textContent = t('invalidName'); form.elements.title.focus(); return; }
        void saving(sheet, async () => {
          await saveIdea(trip, null, values);
          navigate(href('ideas', { tripId: trip.id }, { city: route.query.city, day: route.query.day }), { replace: true });
          announce(t('ideaSaved'));
        });
      });
    }
  };
}

// The context line for each day in Choose a day: "Arrive in Venice at 17:00", "Open day in Venice", ...
function dayLine(trip, day) {
  const stops = dayStops(trip, day);
  const context = dayContext(trip, day);
  const first = stops.find(stop => stop.time);
  if (context.from) return tf('cityToCity', { from: context.from, to: context.to });
  if (!stops.length) return context.city ? tf('openDayIn', { city: context.city }) : t('dayOpen');
  if (first) return tf('firstAt', { title: first.title, time: formatTime(first.time) });
  return tf('stopsIn', { n: stops.length, city: context.city });
}

// Choose a day (design screens 32–35): the suggested day preselected, start time optional (flexible by default).
function schedule(trip, route) {
  const all = trip.ideas ?? trip.stops;
  const idea = all.find(item => item.id === route.params.ideaId);
  if (!idea) return { html: sheetHead(t('notAvailable')) + `<p class="muted">${t('ideaMissing')}</p>` };
  // Already on a day: open that day instead of scheduling twice (§6.3).
  const scheduledDay = trip.ideas ? idea.scheduledDate : idea.date;
  if (scheduledDay) {
    return { html: sheetHead(e(idea.title)) + `<p>${e(tf('alreadyOn', { day: dayText(scheduledDay) }))}</p>
      <a class="pill primary wide" href="${href('itinerary', { tripId: trip.id }, { date: scheduledDay })}">${t('openDay')}</a>` };
  }
  const days = tripDays(trip);
  const preferred = [ideaDay(idea), state.days.get(trip.id)].find(day => days.includes(day)) ?? days[0];
  const choices = days.map(day => `<label class="day-choice"><input type="radio" name="date" value="${day}" ${day === preferred ? 'checked' : ''}>
    <span><strong>${e(dayText(day))}</strong><span class="muted">${e(dayLine(trip, day))}</span></span>${day === ideaDay(idea) ? `<span class="tag">${t('suggested')}</span>` : ''}</label>`).join('');
  return {
    html: sheetHead(t('chooseDay'), e(idea.title)) + `<form class="form-fields">
      <fieldset class="day-choices"><legend class="sr">${t('chooseDay')}</legend>${choices}</fieldset>
      <label>${t('startTime')}<input name="time" type="time"><span class="muted">${t('startTimeHelp')}</span></label>
      <p class="error" role="alert"></p>
      <button class="primary wide" type="submit" data-confirm>${e(tf('addToWeekday', { day: weekday(preferred) }))}</button>
    </form>`,
    static: true,
    mount(sheet) {
      const form = sheet.querySelector('form');
      const confirm = sheet.querySelector('[data-confirm]');
      form.addEventListener('change', () => { confirm.textContent = tf('addToWeekday', { day: weekday(form.elements.date.value) }); });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const { date, time } = Object.fromEntries(new FormData(form));
        void saving(sheet, async () => {
          const result = await scheduleIdea(trip, idea, date, time);
          const day = result.date ?? date;
          state.days.set(trip.id, day);
          navigate(href('itinerary', { tripId: trip.id }, { date: day }), { replace: true });
          announce(result.existing ? tf('alreadyOn', { day: dayText(day) }) : tf('addedTo', { day: dayText(day) }));
        });
      });
    }
  };
}

export function sheet(trip, route) {
  if (!canEditContent(trip, 'plan')) return null;
  return { newIdea, schedule }[route.sheet]?.(trip, route) ?? null;
}

export const actions = {
  idea: (trip, id) => editIdea(trip, findIdea(trip, id))
};
