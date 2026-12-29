// /account: who is signed in, and sign-out (which deletes this account's saved copies on the device, §4.4).
import { configured } from '../config.js';
import { signIn } from '../auth.js';
import { account, signOutAccount } from '../sync.js';
import { t, e, navigate, announce } from '../ui.js';

export function accountView() {
  const user = account.user;
  const body = !configured() ? `<h2>${t('authNotConfigured')}</h2><p>${t('authNotConfiguredHelp')}</p>`
    : account.status === 'loading' ? `<p>${t('loading')}</p>`
    : user ? `<h2>${t('signedInAs')}</h2><p>${e(user.email)}</p><p class="lead-note">${t('signOutHelp')}</p>
        <button type="button" class="lime" data-account-action="out">${t('signOut')}</button>`
    : `<h2>${t('signedOut')}</h2><p>${t('signInHelp')}</p><button type="button" class="lime" data-account-action="in">${t('signInGoogle')}</button>`;
  return {
    html: `<div class="page-head"><h1>${t('account')}</h1></div><section class="explainer" data-account>${body}</section>`,
    mount(root) {
      const box = root.querySelector('[data-account]');
      const fail = error => { box.querySelector('.error')?.remove(); box.insertAdjacentHTML('beforeend', `<p class="error" role="alert">${t('authFailed')} ${e(error?.message ?? '')}</p>`); };
      box.addEventListener('click', event => {
        const action = event.target.closest('[data-account-action]')?.dataset.accountAction;
        if (action === 'in') signIn('/').catch(fail);
        if (action === 'out') signOutAccount().then(() => { navigate('/', { replace: true }); announce(t('signedOutDone')); }, fail);
      });
    }
  };
}
