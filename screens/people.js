// Who's going sheet for a shared trip: roster, roles, removal and single-use invite links (IMPLEMENTATION.md §5.3, §6.2).
import { state, t, tf, e, avatar, announce, render, sheetHead } from '../ui.js';
import { account, refreshTrip } from '../sync.js';
import { createInvite, revokeInvite, updateMember } from '../api.js';
import { can, inviteLink, pendingInvites, roleLabels, rosterRows } from '../sharing.js';

// Kept outside the view so a background refresh doesn't lose the link that was just created.
let created = null; // { tripId, url, copied }
let inviteRole = 'viewer';

const expiry = value => new Intl.DateTimeFormat(state.locale, { dateStyle: 'medium' }).format(new Date(value));

function memberRow(trip, person, manage) {
  const name = person.self ? t('you') : person.name || t('traveler');
  const controls = manage && person.role !== 'organizer'
    ? `<span class="member-controls">
        <select data-member-role="${e(person.id)}" aria-label="${e(tf('roleFor', { name }))}">
          ${['viewer', 'editor'].map(role => `<option value="${role}" ${person.role === role ? 'selected' : ''}>${t(roleLabels[role])}</option>`).join('')}</select>
        <button type="button" class="quiet" data-member-remove="${e(person.id)}" aria-label="${e(tf('removeNamed', { name }))}">${t('removeMember')}</button></span>`
    : `<span class="muted">${t(roleLabels[person.role])}</span>`;
  return `<li>${avatar({ ...person, name })}<strong>${e(name)}</strong>${controls}</li>`;
}

function inviteSection(trip) {
  const link = created?.tripId === trip.id ? created : null;
  const pending = pendingInvites(trip.invites);
  const roleChoice = ['viewer', 'editor'].map(role => `<label class="choice"><input type="radio" name="invite-role" value="${role}" ${inviteRole === role ? 'checked' : ''}>${t(roleLabels[role])}</label>`).join('');
  return `<section class="invite"><h3>${t('inviteTraveler')}</h3>
    <fieldset class="choices"><legend class="sr">${t('inviteRole')}</legend>${roleChoice}</fieldset>
    <button type="button" class="primary wide" data-invite-copy>${link?.copied ? '✓ ' + t('linkCopied') : t('copyInvite')}</button>
    ${link ? `<label>${t(link.copied ? 'inviteLinkCopied' : 'inviteLinkManual')}<input readonly value="${e(link.url)}" data-invite-url></label>` : ''}
    <p class="muted">${t('inviteHelp')}</p>
    ${pending.length ? `<h3>${t('pendingLinks')}</h3><ul class="pending">${pending.map(invite =>
      `<li><span>${t(roleLabels[invite.role])}<span class="muted"> · ${e(tf('expiresOn', { date: expiry(invite.expiresAt) }))}</span></span>
        <button type="button" class="quiet" data-invite-revoke="${e(invite.id)}">${t('revoke')}</button></li>`).join('')}</ul>` : ''}
  </section>`;
}

// Starts the clipboard write inside the tap, as Safari requires, with the link arriving once the invite exists.
function copyInvite(trip) {
  const url = createInvite(trip.id, inviteRole).then(result => inviteLink(location.origin, result.token));
  let copy;
  try {
    copy = globalThis.ClipboardItem && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': url.then(text => new Blob([text], { type: 'text/plain' })) })])
      : url.then(text => navigator.clipboard.writeText(text));
  } catch (error) { copy = Promise.reject(error); }
  return url.then(async text => {
    created = { tripId: trip.id, url: text, copied: await copy.then(() => true, () => false) };
  });
}

// The refresh inside a task can't redraw the sheet while it is busy, so each task calls render() once it has refreshed.
async function busy(task) {
  if (state.busy) return;
  state.busy = true;
  try { await task(); }
  catch (error) { announce(t(error.code ?? 'saveError')); }
  finally { state.busy = false; }
}

export function sharedPeople(trip) {
  const manage = can(trip, 'manage');
  const rows = rosterRows(trip.members, account.user?.id);
  return {
    html: sheetHead(t('whosGoing'), e(trip.title)) + `<ul class="roster">${rows.map(person => memberRow(trip, person, manage)).join('')}</ul>
      ${manage ? inviteSection(trip) : `<p class="muted invite-note">${t('onlyOrganizerInvites')}</p>`}`,
    mount(sheet) {
      if (!trip.complete) void refreshTrip(trip.id);
      const member = id => trip.members.find(item => item.id === id);
      sheet.querySelectorAll('[name="invite-role"]').forEach(control => control.addEventListener('change', () => {
        inviteRole = control.value;
        created = null;
        render();
      }));
      sheet.querySelector('[data-invite-copy]')?.addEventListener('click', () => busy(async () => {
        await copyInvite(trip);
        await refreshTrip(trip.id, { force: true });
        render();
        if (!created.copied) sheet.querySelector('[data-invite-url]')?.select();
      }));
      sheet.querySelectorAll('[data-invite-revoke]').forEach(control => control.addEventListener('click', () => busy(async () => {
        await revokeInvite(control.dataset.inviteRevoke);
        if (created?.tripId === trip.id) created = null;
        await refreshTrip(trip.id, { force: true });
        render();
        announce(t('linkRevoked'));
      })));
      sheet.querySelectorAll('[data-member-role]').forEach(control => control.addEventListener('change', () => busy(async () => {
        try { await updateMember(member(control.dataset.memberRole), { role: control.value }); }
        finally { await refreshTrip(trip.id, { force: true }); render(); }
        announce(t('saved'));
      })));
      sheet.querySelectorAll('[data-member-remove]').forEach(control => control.addEventListener('click', () => {
        const person = member(control.dataset.memberRemove);
        if (!person || !confirm(tf('removeMemberPrompt', { name: person.name || t('traveler'), trip: trip.title }))) return;
        void busy(async () => {
          try { await updateMember(person, { state: 'removed' }); }
          finally { await refreshTrip(trip.id, { force: true }); render(); }
          announce(t('memberRemoved'));
        });
      }));
    }
  };
}
