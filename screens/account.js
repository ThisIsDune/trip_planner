// /account: who is signed in, the face others see, and sign-out (which deletes this account's saved copies on the device, §4.4).
import { configured } from '../config.js';
import { signIn } from '../auth.js';
import { account, chooseAvatar, signOutAccount } from '../sync.js';
import { state, t, e, navigate, announce } from '../ui.js';
import { AVATARS, avatarName, resolveAvatar } from '../avatars.js';
import { mountAccountReminders } from './reminders.js';

// Each choice (and a failed save putting the old face back) re-renders the page; while focus is in the picker it
// returns to the checked face. A render replaces the focused input, so only a move to a live element counts as leaving.
let pickerFocused = false;

// Before the saved choice loads, show the face your trips already have for you.
function currentAvatar(user) {
  const saved = account.avatar !== undefined ? account.avatar
    : account.trips.flatMap(trip => trip.members ?? []).find(member => member.userId === user.id && member.avatar)?.avatar;
  return resolveAvatar(saved, user.id);
}

function avatarPicker(user) {
  const current = currentAvatar(user);
  return `<section class="avatar-picker" aria-labelledby="avatar-title">
    <h2 id="avatar-title">${t('yourAvatar')}</h2><p class="muted">${t('avatarHelp')}</p>
    <fieldset class="avatar-grid"><legend class="sr">${t('yourAvatar')}</legend>
      ${AVATARS.map(item => `<label class="avatar-choice" title="${e(avatarName(item.key, state.locale))}">
        <input type="radio" name="avatar" value="${item.key}" ${item.key === current ? 'checked' : ''}>
        <span class="avatar art" aria-hidden="true">${item.svg}</span><span class="sr">${e(avatarName(item.key, state.locale))}</span></label>`).join('')}
    </fieldset></section>`;
}

export function accountView() {
  const user = account.user;
  const body = !configured() ? `<h2>${t('authNotConfigured')}</h2><p>${t('authNotConfiguredHelp')}</p>`
    : account.status === 'loading' ? `<p>${t('loading')}</p>`
    : user ? `<h2>${t('signedInAs')}</h2><p>${e(user.email)}</p><p class="lead-note">${t('signOutHelp')}</p>
        <button type="button" class="lime" data-account-action="out">${t('signOut')}</button>`
    : `<h2>${t('signedOut')}</h2><p>${t('signInHelp')}</p><button type="button" class="lime" data-account-action="in">${t('signInGoogle')}</button>`;
  return {
    html: `<div class="page-head"><h1>${t('account')}</h1></div>${user && configured() ? avatarPicker(user) : ''}<section class="explainer" data-account>${body}</section>
      <section class="stack" data-account-reminders><h2>${t('yourCalendarReminders')}</h2><p class="muted" role="status"></p>
        <p class="muted" data-calendar-account></p><ul class="field-rows"></ul><div class="item-actions">
        <button type="button" data-calendar-connect hidden>${t('calendarConnect')}</button>
        <button type="button" data-calendar-disconnect hidden>${t('calendarDisconnect')}</button></div></section>`,
    mount(root) {
      mountAccountReminders(root.querySelector('[data-account-reminders]'), Boolean(user));
      const box = root.querySelector('[data-account]');
      const fail = error => { box.querySelector('.error')?.remove(); box.insertAdjacentHTML('beforeend', `<p class="error" role="alert">${t('authFailed')} ${e(error?.message ?? '')}</p>`); };
      box.addEventListener('click', event => {
        const action = event.target.closest('[data-account-action]')?.dataset.accountAction;
        if (action === 'in') signIn('/').catch(fail);
        if (action === 'out') signOutAccount().then(() => { navigate('/', { replace: true }); announce(t('signedOutDone')); }, fail);
      });
      const picker = root.querySelector('.avatar-grid');
      if (pickerFocused) picker?.querySelector('input:checked')?.focus();
      picker?.addEventListener('focusin', () => { pickerFocused = true; });
      picker?.addEventListener('focusout', event => { setTimeout(() => { if (event.target.isConnected) pickerFocused = false; }); });
      picker?.addEventListener('change', event => {
        chooseAvatar(event.target.value).then(() => announce(t('avatarSaved')), error => announce(t(error.code ?? 'saveError')));
      });
    }
  };
}
