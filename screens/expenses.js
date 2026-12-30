// Expenses, Balances, Settle up and the expense form: the shared ledger (IMPLEMENTATION.md §5.3, §6.6; design
// screens 13–16). Device trips have no travelers to split with, so their old budget entries are shown read-only
// until the Phase 7 move.
import { href } from '../router.js';
import { state, t, tf, e, dateText, avatar, announce, money, sheetHead, closeSheet } from '../ui.js';
import { account } from '../sync.js';
import { canEditContent } from '../sharing.js';
import { minorUnits, currencyDigits, id } from '../model.js';
import { balances, entries, formatMoney, impact, shareOf, sharesFor, equalShares } from '../ledger.js';
import { deleteExpense, recordSettlement, reverseSettlement, saveExpense } from '../plan.js';
import { saving } from './stop.js';

const fmt = (amount, currency) => formatMoney(amount, currency, state.locale);
const me = trip => trip.members.find(member => member.userId === account.user?.id);
const member = (trip, memberId) => trip.members.find(item => item.id === memberId);
const nameOf = (trip, memberId) => memberId === me(trip)?.id ? t('you') : member(trip, memberId)?.name || t('traveler');
const face = (trip, memberId) => avatar(memberId === me(trip)?.id ? account.user?.user_metadata?.full_name || 'You' : member(trip, memberId)?.name);
const active = trip => trip.members.filter(item => item.state === 'active');

// Computed once per render; a ledger that doesn't sum to zero shows an error instead of wrong numbers.
function groupsOf(trip) {
  try { return { groups: balances(trip) }; } catch { return { groups: [], broken: true }; }
}

function summary(trip, groups) {
  const self = me(trip)?.id;
  const rows = groups.map(({ currency, net }) => {
    const value = net.get(self) ?? 0;
    return `<div class="balance-row"><span>${t(value > 0 ? 'youreOwed' : value < 0 ? 'youOwe' : 'settled')}</span><b class="${tone(value).trim()}">${e(fmt(value, currency))}</b></div>`;
  }).join('');
  return `<section class="summary-card ledger"><div class="summary-head"><span>${t('yourBalances')}</span>
      ${groups.some(group => group.transfers.length) ? `<a class="pill lime small ledger-edit" href="${href('settle', { tripId: trip.id })}">${t('settleUp')} →</a>` : ''}</div>
    ${rows || `<p>${t('noSharedExpenses')}</p>`}</section>`;
}

const switcher = (trip, current) => `<nav class="switch" aria-label="${t('expenses')}">
  <a href="${href('expenses', { tripId: trip.id })}" data-replace ${current === 'expenses' ? 'aria-current="page"' : ''}>${t('expenses')}</a>
  <a href="${href('balances', { tripId: trip.id })}" data-replace ${current === 'balances' ? 'aria-current="page"' : ''}>${t('balances')}</a></nav>`;

const head = trip => `<div class="page-head"><h1>${t('expenses')}</h1>
  <a class="pill primary ledger-edit" href="${href('expense', { tripId: trip.id })}">+ ${t('expenseSingular')}</a></div>`;

// Money owed reads red; money coming back keeps the green amount colour.
const tone = value => value < 0 ? ' owe' : '';
const row = (left, title, detail, right, value = 0) =>
  `<li>${left}<div><strong>${title}</strong><span class="muted">${detail}</span></div><span class="amount${tone(value)}">${right}</span></li>`;

// A device trip's entries from before the shared ledger, read-only.
function legacyView(trip) {
  const items = trip.expenses ?? [];
  return {
    html: `<div class="page-head"><h1>${t('expenses')}</h1></div>
      <section class="explainer"><h2>${t('ledgerNeedsSharing')}</h2><p>${t('ledgerNeedsSharingHelp')}</p></section>
      ${items.length ? `<h2 class="section-title">${t('legacyEntries')}</h2><ul class="list">${items.map(item => `<li><div class="row-main"><strong>${e(item.title)}</strong>
        <span class="muted">${e([item.date ? dateText(item.date) : '', item.category].filter(Boolean).join(' · '))}</span></div>
        <span class="amount">${e(money(trip, item.amount))}</span></li>`).join('')}</ul>` : ''}`
  };
}

export function expensesView(trip) {
  if (!trip.shared) return legacyView(trip);
  const { groups, broken } = groupsOf(trip);
  const self = me(trip)?.id;
  const editable = canEditContent(trip, 'expenses');
  const list = entries(trip).map(({ kind, item }) => {
    if (kind === 'expense') {
      const share = shareOf(item, self);
      const effect = impact(item, self);
      const detail = tf('paidAmount', { name: nameOf(trip, item.payerId), amount: fmt(item.amount, item.currency) })
        + (share === null ? ' · ' + t('notIncluded') : ' · ' + tf('yourShare', { amount: fmt(share, item.currency) }));
      const right = effect === 0 ? t('even') : (effect > 0 ? '+' : '−') + fmt(effect, item.currency);
      const title = editable ? `<a href="${href('expense', { tripId: trip.id, expenseId: item.id })}">${e(item.description)}</a>` : e(item.description);
      return row(face(trip, item.payerId), title, e(detail), e(right), effect);
    }
    const detail = tf('paidTo', { from: nameOf(trip, item.fromId), to: nameOf(trip, item.toId), amount: fmt(item.amount, item.currency) });
    const label = item.reverses ? t('reversal') : item.reversed ? t('reversed') : t('settled');
    const undo = editable && !item.reverses && !item.reversed
      ? ` <button type="button" class="quiet ledger-edit" data-action="reverse-payment" data-id="${e(item.id)}">${t('reverse')}</button>` : '';
    return row(face(trip, item.fromId), t(item.reverses ? 'paymentReversal' : 'payment'), e(detail) + undo, e(label));
  }).join('');
  return {
    html: head(trip) + (broken ? `<p class="error" role="alert">${t('ledgerBroken')}</p>` : '') + summary(trip, groups) + switcher(trip, 'expenses')
      + (list ? `<ul class="list ledger-list">${list}</ul>` : `<p class="empty">${t('noSharedExpenses')}</p>`)
  };
}

export function balancesView(trip) {
  if (!trip.shared) return legacyView(trip);
  const { groups, broken } = groupsOf(trip);
  const sections = groups.map(({ currency, net, total, people }) => `<h2 class="section-title">${e(tf('groupSpent', { currency, amount: fmt(total, currency) }))}</h2>
    <ul class="list ledger-list">${people.map(memberId => {
      const value = net.get(memberId);
      const gone = member(trip, memberId)?.state === 'removed' ? ` · ${t('leftTrip')}` : '';
      return row(face(trip, memberId), e(nameOf(trip, memberId)), e(t(value > 0 ? 'getsBack' : value < 0 ? 'owes' : 'settled')) + gone, e(fmt(value, currency)), value);
    }).join('')}</ul>`).join('');
  return {
    html: head(trip) + (broken ? `<p class="error" role="alert">${t('ledgerBroken')}</p>` : '') + summary(trip, groups) + switcher(trip, 'balances')
      + (sections || `<p class="empty">${t('noSharedExpenses')}</p>`)
  };
}

// Settle up: suggested transfers, recorded only after the confirm dialog. Nothing is paid through the app.
let pending = null; // { transfer, request } while the dialog is open
export function settleView(trip) {
  if (!trip.shared) return legacyView(trip);
  const { groups } = groupsOf(trip);
  const transfers = groups.flatMap(group => group.transfers);
  const editable = canEditContent(trip, 'expenses');
  const body = !transfers.length
    ? `<section class="summary-card ledger"><p class="summary-value small">${t('everyoneSettled')}</p>
        ${groups.map(group => `<p>${e(tf('groupSpent', { currency: group.currency, amount: fmt(group.total, group.currency) }))}</p>`).join('')}</section>
      <a class="pill mist" href="${href('expenses', { tripId: trip.id })}">${t('viewExpenses')} →</a>`
    : `<ul class="list ledger-list">${transfers.map((transfer, index) => {
        const text = `<strong>${e(nameOf(trip, transfer.fromId))} → ${e(nameOf(trip, transfer.toId))}</strong>`;
        const amount = `<span class="amount">${e(fmt(transfer.amount, transfer.currency))}${editable ? ' ›' : ''}</span>`;
        return editable
          ? `<li><button type="button" class="pay-row" data-pay="${index}">${face(trip, transfer.fromId)}${text}${amount}</button></li>`
          : `<li>${face(trip, transfer.fromId)}<div>${text}</div>${amount}</li>`;
      }).join('')}</ul>
      <dialog class="confirm" aria-labelledby="confirm-title"><h2 id="confirm-title">${t('recordPayment')}</h2><p data-confirm-text></p>
        <p class="error" role="alert"></p>
        <div class="stack"><button type="button" class="primary wide" data-confirm>${t('confirmPayment')}</button>
          <button type="button" class="mist wide" data-cancel>${t('cancel')}</button></div></dialog>`;
  return {
    html: `<div class="page-head"><h1>${t('settleUp')}</h1><a class="pill mist" href="${href('expenses', { tripId: trip.id })}">${t('back')}</a></div>
      <p class="muted subhead">${t('settleHelp')}</p>${body}`,
    mount(root) {
      const dialog = root.querySelector('dialog.confirm');
      if (!dialog) return;
      root.querySelectorAll('[data-pay]').forEach(control => control.addEventListener('click', () => {
        if (!canEditContent(trip, 'expenses')) return;
        const transfer = transfers[Number(control.dataset.pay)];
        // One request ID per confirmation, so a retry after a lost response records once.
        pending = { transfer, request: id() };
        dialog.querySelector('[data-confirm-text]').textContent = tf('confirmPaymentText',
          { from: nameOf(trip, transfer.fromId), to: nameOf(trip, transfer.toId), amount: fmt(transfer.amount, transfer.currency) });
        dialog.querySelector('.error').textContent = '';
        dialog.showModal();
      }));
      dialog.querySelector('[data-cancel]').addEventListener('click', () => { pending = null; dialog.close(); });
      dialog.querySelector('[data-confirm]').addEventListener('click', () => saving(dialog, async () => {
        if (!pending) return;
        try { await recordSettlement(trip, pending.transfer, pending.request); }
        catch (error) {
          if (error.code === 'staleSuggestion') { pending = null; dialog.close(); announce(t('staleSuggestion')); return; }
          throw error;
        }
        pending = null;
        dialog.close();
        announce(t('paymentRecorded'));
      }));
      return () => { if (dialog.open) dialog.close(); };
    }
  };
}

// Add or edit an expense (design screen 14; editing is a design gap built from the same form).
function expenseSheet(trip, route) {
  const expense = route.params.expenseId ? trip.expenses.find(item => item.id === route.params.expenseId) : null;
  if (route.params.expenseId && !expense) return { html: sheetHead(t('notAvailable')) + `<p class="muted">${t('notAvailableHelp')}</p>` };
  if (!canEditContent(trip, 'expenses')) return { html: sheetHead(t('notAvailable')) + `<p class="muted">${t('forbidden')}</p>` };
  const people = active(trip);
  const currency = expense?.currency ?? trip.currency;
  const currencies = Intl.supportedValuesOf('currency');
  const included = new Set(expense ? expense.shares.map(share => share.memberId) : people.map(item => item.id));
  const amountText = (value, code) => value == null ? '' : (value / 10 ** currencyDigits(code)).toFixed(currencyDigits(code));
  const participants = people.map(person => `<li class="participant"><label class="check"><input type="checkbox" name="member" value="${e(person.id)}" ${included.has(person.id) ? 'checked' : ''}>
      ${face(trip, person.id)}<span>${e(nameOf(trip, person.id))}</span></label>
      <span class="aside" data-share="${e(person.id)}"></span>
      <input class="exact" name="exact-${e(person.id)}" inputmode="decimal" aria-label="${e(tf('shareFor', { name: nameOf(trip, person.id) }))}"
        value="${e(expense?.split === 'exact' ? amountText(shareOf(expense, person.id), currency) : '')}" hidden></li>`).join('');
  return {
    static: true,
    html: sheetHead(t(expense ? 'editExpense' : 'addExpense')) + `<form class="form-fields expense-form" novalidate>
      <label>${t('description')}<input name="description" required maxlength="48" value="${e(expense?.description ?? '')}" placeholder="${t('descriptionExample')}"></label>
      <div class="field-row"><label>${t('currency')}<select name="currency">${currencies.map(code => `<option ${code === currency ? 'selected' : ''}>${code}</option>`).join('')}</select></label>
        <label>${t('amount')}<input name="amount" required inputmode="decimal" value="${e(amountText(expense?.amount, currency))}"></label></div>
      <label>${t('paidBy')}<select name="payer">${people.map(person => `<option value="${e(person.id)}" ${person.id === (expense?.payerId ?? me(trip)?.id) ? 'selected' : ''}>${e(nameOf(trip, person.id))}</option>`).join('')}</select></label>
      <label>${t('splitBetween')}<select name="split"><option value="equal">${t('equally')}</option><option value="exact" ${expense?.split === 'exact' ? 'selected' : ''}>${t('exactAmounts')}</option></select></label>
      <ul class="list participants">${participants}</ul>
      <p class="muted" data-split-status role="status"></p>
      <p class="error" role="alert"></p>
      <div class="stack"><button type="submit" class="primary wide">${t('saveExpense')}</button>
        ${expense ? `<button type="button" class="mist wide danger-text" data-delete-expense>${t('remove')}</button>` : ''}</div></form>`,
    mount(sheet) {
      const form = sheet.querySelector('form');
      const fields = form.elements;
      const status = form.querySelector('[data-split-status]');
      const fresh = id(); // one ID per open form, so a retried save of a new expense records once
      const parse = (value, code) => { try { return minorUnits(value.trim(), code); } catch { return undefined; } };
      // Reads the form into ledger values; shares are recomputed on every change and shown before saving.
      const read = () => {
        const code = fields.currency.value;
        const amount = parse(fields.amount.value, code);
        const chosen = [...form.querySelectorAll('[name=member]:checked')].map(control => control.value);
        const exact = Object.fromEntries(people.map(person => [person.id, parse(fields['exact-' + person.id].value || '0', code)]));
        return { code, amount, chosen, exact, split: fields.split.value };
      };
      const update = () => {
        const { code, amount, chosen, exact, split } = read();
        const shares = split === 'equal' && amount ? equalShares(amount, chosen, people) : [];
        for (const person of people) {
          const on = chosen.includes(person.id);
          fields['exact-' + person.id].hidden = split !== 'exact' || !on;
          const share = shares.find(item => item.memberId === person.id)?.share;
          sheet.querySelector(`[data-share="${CSS.escape(person.id)}"]`).textContent = !on ? t('excluded') : split === 'equal' ? (share == null ? '' : fmt(share, code)) : '';
        }
        if (!chosen.length) status.textContent = t('selectTraveler');
        else if (split === 'exact' && amount) {
          const sum = chosen.reduce((total, memberId) => total + (exact[memberId] ?? 0), 0);
          status.textContent = sum === amount ? '' : tf('sharesMustAddTo', { amount: fmt(amount, code) });
        } else status.textContent = '';
      };
      form.addEventListener('input', update);
      form.addEventListener('change', update);
      update();
      form.addEventListener('submit', event => {
        event.preventDefault();
        void saving(form, async () => {
          const { code, amount, chosen, exact, split } = read();
          const description = fields.description.value.trim();
          if (!description) throw new Error('invalidName');
          if (!amount || amount < 1 || amount >= 1000000 * 10 ** currencyDigits(code)) throw new Error('amountError');
          const result = sharesFor({ amount, split, participants: chosen, exact }, people);
          if (result.error) throw new Error(result.error);
          await saveExpense(trip, expense, { id: fresh, description, currency: code, amount, payerId: fields.payer.value, split, shares: result.shares });
          announce(t('saved'));
          closeSheet();
        });
      });
      sheet.querySelector('[data-delete-expense]')?.addEventListener('click', () => {
        if (!confirm(t('deletePrompt'))) return;
        void saving(form, async () => {
          await deleteExpense(trip, expense);
          announce(t('deleted'));
          closeSheet();
        });
      });
    }
  };
}

export const sheet = (trip, route) => route.sheet === 'expense' ? expenseSheet(trip, route) : null;

export const actions = {
  'reverse-payment': async (trip, paymentId) => {
    const payment = trip.settlements.find(item => item.id === paymentId);
    if (!payment || !confirm(tf('reversePrompt', { from: nameOf(trip, payment.fromId), to: nameOf(trip, payment.toId), amount: fmt(payment.amount, payment.currency) }))) return;
    try { await reverseSettlement(trip, payment, id()); announce(t('paymentReversed')); }
    catch (error) { announce(t(error.code ?? 'saveError')); }
  }
};
