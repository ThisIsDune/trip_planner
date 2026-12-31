// Expenses, Settle up and the expense form: the shared ledger (IMPLEMENTATION.md §5.3, §6.6; design screens 13–16).
// One screen: the Balances card, a Who paid row per traveler (tap to filter the list), then the list.
// Device trips have no travelers to split with, so their old budget entries are shown read-only until the Phase 7 move.
import { href } from '../router.js';
import { state, t, tf, e, dateText, avatar, announce, money, sheetHead, closeSheet, render } from '../ui.js';
import { account } from '../sync.js';
import { canEditContent } from '../sharing.js';
import { minorUnits, currencyDigits, id } from '../model.js';
import { balances, entries, formatAmount, formatMoney, paidBy, shareOf, sharesFor, equalShares } from '../ledger.js';
import { RATES_DATE, roughUsd } from '../rates.js';
import { CATEGORIES, categoryIcon, categoryOf } from '../categories.js';
import { deleteExpense, recordSettlement, reverseSettlement, saveExpense } from '../plan.js';
import { saving } from './stop.js';

const fmt = (amount, currency) => formatMoney(amount, currency, state.locale);
const num = (amount, currency) => formatAmount(amount, currency, state.locale);
const me = trip => trip.members.find(member => member.userId === account.user?.id);
const member = (trip, memberId) => trip.members.find(item => item.id === memberId);
const nameOf = (trip, memberId) => memberId === me(trip)?.id ? t('you') : member(trip, memberId)?.name || t('traveler');
const face = (trip, memberId) => avatar({ ...member(trip, memberId), name: memberId === me(trip)?.id ? account.user?.user_metadata?.full_name || 'You' : member(trip, memberId)?.name });
const active = trip => trip.members.filter(item => item.state === 'active');

// Computed once per render; a ledger that doesn't sum to zero shows an error instead of wrong numbers.
function groupsOf(trip) {
  try { return { groups: balances(trip) }; } catch { return { groups: [], broken: true }; }
}

// Balances: what comes back on the left, what to pay on the right, one line per currency. No pronouns; the screen is already yours.
function summary(trip, groups) {
  const self = me(trip)?.id;
  const values = groups.map(({ currency, net }) => ({ currency, value: net.get(self) ?? 0 }));
  const column = (label, items, kind) => `<div><span class="balance-label">${t(label)}</span>
    ${items.map(({ currency, value }) => `<b class="${kind}">${e(fmt(Math.abs(value), currency))}</b>`).join('') || `<span class="balance-none">${t('nothing')}</span>`}</div>`;
  const back = values.filter(item => item.value > 0), pay = values.filter(item => item.value < 0);
  const body = !groups.length ? `<p>${t('noSharedExpenses')}</p>`
    : !back.length && !pay.length ? `<p class="balance-done">${t('allSettled')}</p>`
    : `<div class="balance-cols">${column('getBack', back, '')}${column('toPay', pay, 'owe')}</div>`;
  return `<section class="summary-card ledger"><div class="summary-head"><span>${t('balancesTitle')}</span>
      ${groups.some(group => group.transfers.length) ? `<a class="pill lime small ledger-edit" href="${href('settle', { tripId: trip.id })}">${t('settleUp')} →</a>` : ''}</div>
    ${body}</section>`;
}

const head = trip => `<div class="page-head"><h1>${t('expenses')}</h1>
  <a class="pill primary ledger-edit" href="${href('expense', { tripId: trip.id })}">+ ${t('expenseSingular')}</a></div>`;

// Money owed reads red; money coming back keeps the green amount colour.
const tone = value => value < 0 ? ' owe' : '';
// No avatar: the line under the title already names who paid. The tile on the left shows the category instead.
const tile = (key, label) => `<span class="category-tile ${key}" role="img" aria-label="${e(label)}">${categoryIcon(key)}</span>`;
const row = (icon, title, detail, right, kind = '', payer = '') =>
  `<li${payer ? ` data-payer="${e(payer)}"` : ''}>${icon}<div><strong>${title}</strong><span class="muted">${detail}</span></div><span class="amount${kind}">${right}</span></li>`;

// Who paid: one row per traveler with what they paid in each currency. The bar is split into one shade per currency,
// sized by rough exchange rates (rates.js) only so currencies can share a bar; the numbers beside it are exact.
const shades = [1, .62, .38, .22];
function whoPaid(trip, filter) {
  const rows = paidBy(trip, trip.currency);
  if (!rows.length) return '';
  const currencies = [...new Set(rows.flatMap(item => item.amounts.map(amount => amount.currency)))]
    .sort((a, b) => (a === trip.currency ? '' : a).localeCompare(b === trip.currency ? '' : b));
  const shade = currency => shades[Math.min(currencies.indexOf(currency), shades.length - 1)];
  const value = amounts => amounts.reduce((sum, { amount, currency }) => sum + (roughUsd(amount, currency) ?? 0), 0);
  const max = Math.max(...rows.map(item => value(item.amounts))) || 1;
  const list = rows.map(({ memberId, amounts }) => {
    const bar = amounts.map(({ amount, currency }) => {
      const width = (roughUsd(amount, currency) ?? 0) / max * 100;
      return width ? `<i style="width:${width.toFixed(2)}%;opacity:${shade(currency)}"></i>` : '';
    }).join('');
    const gone = member(trip, memberId)?.state === 'removed' ? `<span class="muted">${t('leftTrip')}</span>` : '';
    return `<li><button type="button" class="payer" data-filter-payer="${e(memberId)}" aria-pressed="${memberId === filter}">
      ${face(trip, memberId)}<span class="payer-name">${e(nameOf(trip, memberId))}${gone}</span>
      <span class="payer-bar" aria-hidden="true">${bar}</span>
      <span class="payer-amounts">${amounts.map(({ amount, currency }) => e(fmt(amount, currency))).join(' · ')}</span></button></li>`;
  }).join('');
  const legend = currencies.length > 1
    ? `<p class="payer-legend">${currencies.map(currency => `<span><i style="opacity:${shade(currency)}"></i>${e(currency)}</span>`).join('')}
        <span class="muted">${e(tf('roughRates', { date: dateText(RATES_DATE) }))}</span></p>` : '';
  return `<section class="who-paid" aria-labelledby="who-paid-title"><div class="section-head"><h2 id="who-paid-title" class="label">${t('whoPaid')}</h2>
      <span class="muted">${t('whoPaidHelp')}</span></div><ul class="list payers">${list}</ul>${legend}</section>
    <p class="payer-filter" data-payer-filter hidden><span></span><button type="button" class="quiet small" data-clear-payer>${t('showAll')}</button></p>`;
}

// The tapped Who paid row, kept while the same trip stays open so a sync re-render doesn't drop it.
let payerFilter = null; // { tripId, memberId }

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
      // The currency appears once, on the total at the right; the line under the name carries bare numbers.
      const detail = tf('paidAmount', { name: nameOf(trip, item.payerId), amount: num(item.amount, item.currency) })
        + (share === null ? ' · ' + t('notIncluded') : ' · ' + tf('yourShare', { amount: num(share, item.currency) }));
      const title = editable ? `<a href="${href('expense', { tripId: trip.id, expenseId: item.id })}">${e(item.description)}</a>` : e(item.description);
      const category = categoryOf(item);
      return row(tile(category, t('cat_' + category)), title, e(detail), e(fmt(item.amount, item.currency)), ' total', item.payerId);
    }
    const detail = tf('paidTo', { from: nameOf(trip, item.fromId), to: nameOf(trip, item.toId), amount: fmt(item.amount, item.currency) });
    const label = item.reverses ? t('reversal') : item.reversed ? t('reversed') : t('settled');
    const undo = editable && !item.reverses && !item.reversed
      ? ` <button type="button" class="quiet ledger-edit" data-action="reverse-payment" data-id="${e(item.id)}">${t('reverse')}</button>` : '';
    return row(tile('payment', t('payment')), t(item.reverses ? 'paymentReversal' : 'payment'), e(detail) + undo, e(label));
  }).join('');
  if (payerFilter?.tripId !== trip.id || !(trip.expenses ?? []).some(item => item.payerId === payerFilter.memberId)) payerFilter = null;
  return {
    html: head(trip) + (broken ? `<p class="error" role="alert">${t('ledgerBroken')}</p>` : '') + summary(trip, groups)
      + whoPaid(trip, payerFilter?.memberId)
      + (list ? `<ul class="list ledger-list">${list}</ul>` : `<p class="empty">${t('noSharedExpenses')}</p>`),
    mount(root) {
      const note = root.querySelector('[data-payer-filter]');
      if (!note) return;
      // Filtering hides rows in place; payments between travelers aren't anyone's spending, so they hide too.
      const apply = () => {
        const chosen = payerFilter?.memberId;
        root.querySelectorAll('[data-filter-payer]').forEach(control => control.setAttribute('aria-pressed', String(control.dataset.filterPayer === chosen)));
        root.querySelectorAll('.ledger-list > li').forEach(item => { item.hidden = Boolean(chosen) && item.dataset.payer !== chosen; });
        note.hidden = !chosen;
        if (chosen) note.querySelector('span').textContent = chosen === self ? t('showingYours') : tf('showingTheirs', { name: nameOf(trip, chosen) });
      };
      root.querySelectorAll('[data-filter-payer]').forEach(control => control.addEventListener('click', () => {
        const memberId = control.dataset.filterPayer;
        payerFilter = payerFilter?.memberId === memberId ? null : { tripId: trip.id, memberId };
        apply();
      }));
      note.querySelector('[data-clear-payer]').addEventListener('click', () => { payerFilter = null; apply(); });
      apply();
    }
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
          if (error.code === 'staleSuggestion') { pending = null; dialog.close(); render(); announce(t('staleSuggestion')); return; }
          throw error;
        }
        pending = null;
        dialog.close();
        // The refresh after recording was held back while the dialog was open; show the updated suggestions now.
        render();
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
  // A new expense starts with no category, so it is a choice rather than a default; older expenses open on Other.
  const chosenCategory = expense ? categoryOf(expense) : null;
  const categories = CATEGORIES.map(key => `<label class="category-option" title="${e(t('cat_' + key))}">
      <input type="radio" name="category" value="${key}" ${key === chosenCategory ? 'checked' : ''}>
      <span class="category-tile ${key}" aria-hidden="true">${categoryIcon(key)}</span><span>${t('catShort_' + key)}</span></label>`).join('');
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
      <fieldset class="category-field"><legend>${t('category')}</legend><div class="category-grid">${categories}</div></fieldset>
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
          const category = form.querySelector('[name=category]:checked')?.value;
          if (!category) throw new Error('chooseCategory');
          if (!amount || amount < 1 || amount >= 1000000 * 10 ** currencyDigits(code)) throw new Error('amountError');
          const result = sharesFor({ amount, split, participants: chosen, exact }, people);
          if (result.error) throw new Error(result.error);
          await saveExpense(trip, expense, { id: fresh, description, category, currency: code, amount, payerId: fields.payer.value, split, shares: result.shares });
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
