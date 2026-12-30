// The shared ledger: splits, balances and suggested transfers (IMPLEMENTATION.md §6.6). Pure, so it runs in Node tests.
// Amounts are integers in each currency's minor units. Every calculation is grouped by currency; nothing converts.
// Member order is the snapshot's order (join time), which breaks every tie.

const check = value => {
  if (!Number.isSafeInteger(value)) throw new RangeError('amount out of range');
  return value;
};

// Equal split: whole units each, and the remainder one unit at a time to the first participants in member order.
// `participants` is a list of member IDs; the result follows the same member order as `members`.
export function equalShares(amount, participants, members) {
  const chosen = members.filter(member => participants.includes(member.id));
  if (!chosen.length) return [];
  const base = Math.floor(amount / chosen.length);
  const extra = amount % chosen.length;
  return chosen.map((member, index) => ({ memberId: member.id, share: base + (index < extra ? 1 : 0) }));
}

// Signed effect of each entry, per member: expenses credit the payer and debit each share; a payment credits the
// sender and debits the recipient. Positive means owed money; negative means owes.
function effects(trip) {
  const rows = [];
  for (const expense of trip.expenses ?? []) {
    rows.push({ currency: expense.currency, memberId: expense.payerId, amount: expense.amount });
    for (const share of expense.shares) rows.push({ currency: expense.currency, memberId: share.memberId, amount: -share.share });
  }
  for (const payment of trip.settlements ?? []) {
    rows.push({ currency: payment.currency, memberId: payment.fromId, amount: payment.amount });
    rows.push({ currency: payment.currency, memberId: payment.toId, amount: -payment.amount });
  }
  return rows;
}

// Repeatedly pair the largest debtor with the largest creditor for the smaller amount; ties go to the member who
// comes first. Matches the design preview.
export function suggestTransfers(net, order) {
  const balance = new Map(order.map(id => [id, net.get(id) ?? 0]));
  const pick = sign => order.reduce((best, id) => {
    const value = balance.get(id) * sign;
    return value > 0 && (best === null || value > balance.get(best) * sign) ? id : best;
  }, null);
  const transfers = [];
  for (let from = pick(-1), to = pick(1); from !== null && to !== null; from = pick(-1), to = pick(1)) {
    const amount = Math.min(-balance.get(from), balance.get(to));
    transfers.push({ fromId: from, toId: to, amount });
    balance.set(from, balance.get(from) + amount);
    balance.set(to, balance.get(to) - amount);
  }
  return transfers;
}

// One group per currency (sorted by code): net balance per member, group spend (expenses only, so payments never
// change it), and the suggested transfers. Throws if a currency doesn't sum to zero, which would mean bad data.
export function balances(trip) {
  const order = trip.members.map(member => member.id);
  const groups = new Map();
  for (const row of effects(trip)) {
    if (!groups.has(row.currency)) groups.set(row.currency, new Map());
    const net = groups.get(row.currency);
    net.set(row.memberId, check((net.get(row.memberId) ?? 0) + row.amount));
  }
  return [...groups.keys()].sort().map(currency => {
    const net = groups.get(currency);
    const sum = [...net.values()].reduce((total, value) => check(total + value), 0);
    if (sum !== 0) throw new Error('Unbalanced ledger in ' + currency);
    const total = (trip.expenses ?? []).filter(expense => expense.currency === currency).reduce((spent, expense) => check(spent + expense.amount), 0);
    // Members who left still appear while they have a balance or history in this currency.
    const people = order.filter(id => net.has(id));
    return { currency, net, total, people, transfers: suggestTransfers(net, order).map(transfer => ({ ...transfer, currency })) };
  });
}

// What each member paid for the group, per currency (expenses only; payments between members don't count).
// Members in snapshot order, only those who paid something; each member's currencies list `first` (the trip
// currency) ahead of the rest, which are alphabetical.
export function paidBy(trip, first) {
  const paid = new Map();
  for (const expense of trip.expenses ?? []) {
    if (!paid.has(expense.payerId)) paid.set(expense.payerId, new Map());
    const amounts = paid.get(expense.payerId);
    amounts.set(expense.currency, check((amounts.get(expense.currency) ?? 0) + expense.amount));
  }
  const rank = currency => currency === first ? '' : currency;
  return trip.members.filter(member => paid.has(member.id)).map(member => ({
    memberId: member.id,
    amounts: [...paid.get(member.id)].sort(([a], [b]) => rank(a).localeCompare(rank(b))).map(([currency, amount]) => ({ currency, amount }))
  }));
}

// What one expense means for the viewing member: +x owed to them, −x they owe, or 0 (Even).
export function impact(expense, memberId) {
  const share = expense.shares.find(item => item.memberId === memberId)?.share ?? 0;
  return (expense.payerId === memberId ? expense.amount : 0) - share;
}

export const shareOf = (expense, memberId) => expense.shares.find(item => item.memberId === memberId)?.share ?? null;

// Expenses and payments in one list, newest first.
export function entries(trip) {
  const items = [
    ...(trip.expenses ?? []).map(expense => ({ kind: 'expense', at: expense.createdAt, item: expense })),
    ...(trip.settlements ?? []).map(payment => ({ kind: 'payment', at: payment.recordedAt, item: payment }))
  ];
  return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

// Validates an expense form. values: { amount (minor units), split, participants: [ids], exact: { id: minor units } }.
// Returns { shares } or { error: strings.js key }.
export function sharesFor(values, members) {
  if (!values.participants.length) return { error: 'selectTraveler' };
  if (values.split === 'equal') return { shares: equalShares(values.amount, values.participants, members) };
  const shares = members.filter(member => values.participants.includes(member.id))
    .map(member => ({ memberId: member.id, share: values.exact[member.id] ?? 0 }));
  if (shares.some(share => !Number.isSafeInteger(share.share) || share.share < 0)) return { error: 'amountError' };
  const sum = shares.reduce((total, share) => total + share.share, 0);
  return sum === values.amount ? { shares } : { error: 'sharesMustAdd' };
}

// "36 USD", "1,234.50 EUR", "1,500 JPY": a localized number followed by the ISO code. Whole amounts drop the decimals.
export function formatMoney(amount, currency, locale = 'en') {
  return formatAmount(amount, currency, locale) + ' ' + currency;
}

// The same number without the ISO code, for lines where the currency is already shown next to them.
export function formatAmount(amount, currency, locale = 'en') {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  const scale = 10 ** digits;
  const value = Math.abs(amount) / scale;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: amount % scale ? digits : 0, maximumFractionDigits: digits }).format(value);
}
