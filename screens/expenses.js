// Expenses tab. Phase 5 replaces this with the shared ledger (IMPLEMENTATION.md §6.6); until then the
// existing personal budget records stay readable and editable here, clearly labeled as legacy.
import { totals, bookingShare } from '../model.js';
import { t, e, dateText, money } from '../ui.js';
import { editBooking, editBudget, editExpense } from '../editors.js';

export function expensesView(trip) {
  const sum = totals(trip);
  const rows = [...trip.bookings.filter(item => item.cost != null).map(item => ({ ...item, booking: true, amount: bookingShare(item) })), ...trip.expenses];
  const headline = sum.remaining === null ? 'total' : sum.remaining < 0 ? 'over' : 'remaining';
  return {
    html: `<div class="page-head"><h1>${t('expenses')}</h1><button type="button" class="pill primary content-edit" data-action="expense" data-id="">+ ${t('expenseSingular')}</button></div>
      <p class="muted subhead">${t('legacyBudgetNote')}</p>
      <section class="summary-card"><div class="summary-head"><span>${t(headline)}</span><button type="button" class="pill lime small content-edit" data-action="set-budget">${t('setBudget')}</button></div>
        <p class="summary-value">${e(money(trip, sum.remaining === null ? sum.total : Math.abs(sum.remaining)))}</p>
        <p>${e(trip.budget == null ? t('noBudget') : t('budget') + ' ' + money(trip, trip.budget))}</p></section>
      ${rows.length ? `<ul class="list">${rows.map(item => `<li><button type="button" class="row-main" data-action="${item.booking ? 'booking' : 'expense'}" data-id="${e(item.id)}">
          <strong>${e(item.title)}</strong><span class="muted">${e(item.booking ? t('fromBooking') + ' · ' + t(item.status) : [dateText(item.date), item.category].filter(Boolean).join(' · '))}</span></button>
          <span class="amount">${e(money(trip, item.amount))}</span></li>`).join('')}</ul>` : `<p class="empty">${t('noExpenses')}</p>`}`
  };
}

export const actions = {
  expense: (trip, id) => editExpense(trip, id),
  booking: (trip, id) => editBooking(trip, id),
  'set-budget': trip => editBudget(trip)
};
