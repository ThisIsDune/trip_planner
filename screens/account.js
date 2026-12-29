// /account: Phase 0 sign-in round-trip check. Phase 2 replaces it with the sign-in and Join trip pages.
import { configured } from '../config.js';
import { currentUser, signIn, signOut } from '../auth.js';
import { t, e } from '../ui.js';

export function accountView() {
  return {
    html: `<div class="page-head"><h1>${t('account')}</h1></div><section class="explainer" data-account><p>…</p></section>`,
    mount(root) {
      const box = root.querySelector('[data-account]');
      let active = true;
      const show = html => { if (active) box.innerHTML = html; };
      const fail = error => show(`<h2>${t('authFailed')}</h2><p>${e(error?.message ?? '')}</p>`);
      if (!configured()) {
        show(`<h2>${t('authNotConfigured')}</h2><p>${t('authNotConfiguredHelp')}</p>`);
        return () => { active = false; };
      }
      currentUser().then(user => {
        show(user
          ? `<h2>${t('signedInAs')}</h2><p>${e(user.email)}</p><p class="lead-note">${e(user.id)}</p><button type="button" class="lime" data-account-action="out">${t('signOut')}</button>`
          : `<h2>${t('signedOut')}</h2><button type="button" class="lime" data-account-action="in">${t('signInGoogle')}</button>`);
      }).catch(fail);
      box.addEventListener('click', event => {
        const action = event.target.closest('[data-account-action]')?.dataset.accountAction;
        if (action === 'in') signIn('/account').catch(fail);
        if (action === 'out') signOut().then(() => location.reload(), fail);
      });
      return () => { active = false; };
    }
  };
}
