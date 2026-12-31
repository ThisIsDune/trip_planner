// /join: invitation redemption (IMPLEMENTATION.md §6.2). The token arrives in the URL fragment; app.js moves it to
// sessionStorage and strips it from the address bar. Only an explicit, signed-in "Join trip" consumes it.
import { configured } from '../config.js';
import { signIn } from '../auth.js';
import { account, refreshList } from '../sync.js';
import { peekInvite, redeemInvite } from '../api.js';
import { href } from '../router.js';
import { t, tf, e, navigate, announce } from '../ui.js';
import { roleLabels } from '../sharing.js';

export const INVITE_KEY = 'trip-invite';

export function keepInviteToken(token) {
  try { sessionStorage.setItem(INVITE_KEY, token); } catch {}
}
const storedToken = () => { try { return sessionStorage.getItem(INVITE_KEY); } catch { return null; } };
export const pendingInvite = () => Boolean(storedToken());
const clearToken = () => { try { sessionStorage.removeItem(INVITE_KEY); } catch {} };

const home = () => `<a class="pill lime" href="/">${t('goToTrips')}</a>`;
let last = null; // The last outcome, so a re-render after the token is cleared still shows it.
const stopped = { invalid: 'inviteInvalid', used: 'inviteUsed', expired: 'inviteExpired', revoked: 'inviteRevoked' };

export function joinView() {
  return {
    html: `<div class="page-head"><h1>${t('joinTrip')}</h1></div><section class="explainer join" data-join aria-live="polite"><p>${t('loading')}</p></section>`,
    mount(root) {
      const box = root.querySelector('[data-join]');
      let active = true;
      const show = html => { if (active) box.innerHTML = html; };
      const token = storedToken();
      const failed = error => show(`<h2>${t(error.code ?? 'saveError')}</h2><button type="button" class="lime" data-join-action="retry">${t('tryAgain')}</button>`);

      function result(outcome) {
        last = outcome;
        if (outcome.status === 'valid') {
          show(`<h2>${e(outcome.title)}</h2><p>${e(tf('joinAs', { role: t(roleLabels[outcome.role]) }))}</p>
            <p class="lead-note">${t('joinDisclosure')}</p>
            <button type="button" class="lime" data-join-action="accept">${t('joinTrip')}</button>`);
        } else if (outcome.status === 'member' || outcome.status === 'joined') {
          clearToken();
          show(`<h2>${e(outcome.title ?? t('alreadyMember'))}</h2><p>${t('alreadyMemberHelp')}</p>
            <a class="pill lime" href="${href('itinerary', { tripId: outcome.tripId })}">${t('openItinerary')}</a>`);
        } else {
          clearToken();
          show(`<h2>${t(stopped[outcome.status] ?? 'inviteInvalid')}</h2><p>${t('inviteAskAgain')}</p>${home()}`);
        }
      }

      const peek = () => peekInvite(token).then(result, failed);
      if (!token && last) result(last);
      else if (!token) show(`<h2>${t('inviteMissing')}</h2><p>${t('inviteAskAgain')}</p>${home()}`);
      else if (!configured()) show(`<h2>${t('authNotConfigured')}</h2><p>${t('authNotConfiguredHelp')}</p>`);
      else if (account.status === 'loading') show(`<p>${t('loading')}</p>`);
      else if (account.status !== 'signedIn') {
        show(`<h2>${t('joinSignIn')}</h2><p>${t('joinSignInHelp')}</p>
          <button type="button" class="lime" data-join-action="sign-in">${t('signInGoogle')}</button>`);
      } else void peek();

      box.addEventListener('click', async event => {
        const action = event.target.closest('[data-join-action]')?.dataset.joinAction;
        if (action === 'sign-in') signIn('/join').catch(failed);
        if (action === 'retry') { show(`<p>${t('loading')}</p>`); void peek(); }
        if (action !== 'accept') return;
        event.target.disabled = true;
        try {
          const outcome = await redeemInvite(token);
          if (outcome.status !== 'joined' && outcome.status !== 'member') { result(outcome); return; }
          await refreshList();
          clearToken();
          navigate(href('itinerary', { tripId: outcome.tripId }), { replace: true });
          announce(t('joined'));
        } catch (error) { failed(error); }
      });
      return () => { active = false; };
    }
  };
}
