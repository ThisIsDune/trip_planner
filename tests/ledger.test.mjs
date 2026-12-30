import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balances, equalShares, formatAmount, formatMoney, impact, paidBy, sharesFor, suggestTransfers } from '../ledger.js';

const members = [{ id: 'you', state: 'active' }, { id: 'maya', state: 'active' }, { id: 'leo', state: 'active' }];
const even = (id, payerId, currency, amount, ids = ['you', 'maya', 'leo']) =>
  ({ id, payerId, currency, amount, split: 'equal', shares: equalShares(amount, ids, members), createdAt: id });
const plain = group => Object.fromEntries(group.net);

test('equal split gives the remainder one unit at a time in member order', () => {
  assert.deepEqual(equalShares(1000, ['leo', 'you', 'maya'], members).map(share => share.share), [334, 333, 333]);
  assert.deepEqual(equalShares(1001, ['maya', 'leo'], members), [{ memberId: 'maya', share: 501 }, { memberId: 'leo', share: 500 }]);
  assert.deepEqual(equalShares(2, ['you', 'maya', 'leo'], members).map(share => share.share), [1, 1, 0]);
});

test('matches the design preview: balances and suggested transfers per currency', () => {
  const trip = { members, settlements: [], expenses: [
    even('a', 'maya', 'USD', 3600), even('b', 'leo', 'EUR', 3000), even('c', 'maya', 'EUR', 9000), even('d', 'you', 'EUR', 18000)] };
  const [eur, usd] = balances(trip);
  assert.equal(eur.currency, 'EUR');
  assert.deepEqual(plain(eur), { you: 8000, maya: -1000, leo: -7000 });
  assert.equal(eur.total, 30000);
  assert.deepEqual(eur.transfers.map(({ fromId, toId, amount }) => [fromId, toId, amount]), [['leo', 'you', 7000], ['maya', 'you', 1000]]);
  assert.deepEqual(plain(usd), { you: -1200, maya: 2400, leo: -1200 });
  // Tie between two debtors: the member who comes first pays first.
  assert.deepEqual(usd.transfers.map(({ fromId, toId, amount }) => [fromId, toId, amount]), [['you', 'maya', 1200], ['leo', 'maya', 1200]]);
});

test('exact shares, and a payer left out of their own split', () => {
  const trip = { members, settlements: [], expenses: [{ id: 'x', payerId: 'you', currency: 'EUR', amount: 900, split: 'exact',
    shares: [{ memberId: 'maya', share: 600 }, { memberId: 'leo', share: 300 }] }] };
  assert.deepEqual(plain(balances(trip)[0]), { you: 900, maya: -600, leo: -300 });
  assert.equal(impact(trip.expenses[0], 'you'), 900);
  assert.equal(impact(trip.expenses[0], 'maya'), -600);
  assert.equal(impact(even('e', 'you', 'EUR', 300), 'maya'), -100);
});

test('payments settle balances without changing group spend', () => {
  const trip = { members, expenses: [even('a', 'maya', 'EUR', 3000)], settlements: [] };
  const before = balances(trip)[0];
  trip.settlements = before.transfers.map((transfer, index) => ({ id: 'p' + index, ...transfer, recordedAt: 'z' }));
  const after = balances(trip)[0];
  assert.deepEqual(plain(after), { you: 0, maya: 0, leo: 0 });
  assert.equal(after.total, before.total);
  assert.deepEqual(after.transfers, []);
  // A reversal is an opposite payment: the debt comes back.
  trip.settlements.push({ id: 'r', fromId: 'maya', toId: 'you', currency: 'EUR', amount: 1000, reverses: 'p0', recordedAt: 'zz' });
  assert.deepEqual(plain(balances(trip)[0]), { you: -1000, maya: 1000, leo: 0 });
});

test('a removed member keeps their balance and can be settled with', () => {
  const trip = { members: [...members.slice(0, 2), { id: 'leo', state: 'removed' }], settlements: [], expenses: [even('a', 'you', 'EUR', 900)] };
  const [eur] = balances(trip);
  assert.equal(eur.net.get('leo'), -300);
  assert.deepEqual(eur.transfers.map(({ fromId, toId }) => [fromId, toId]), [['maya', 'you'], ['leo', 'you']]);
});

test('JPY and three-decimal currencies stay in their own minor units', () => {
  const trip = { members, settlements: [], expenses: [even('y', 'you', 'JPY', 1000), even('k', 'maya', 'KWD', 1001, ['maya', 'leo'])] };
  const [jpy, kwd] = balances(trip);
  assert.deepEqual(plain(jpy), { you: 666, maya: -333, leo: -333 });
  assert.deepEqual(plain(kwd), { maya: 500, leo: -500 });
  assert.equal(formatMoney(1500, 'JPY'), '1,500 JPY');
  assert.equal(formatMoney(1001, 'KWD'), '1.001 KWD');
  assert.equal(formatMoney(3600, 'USD'), '36 USD');
  assert.equal(formatMoney(-1250, 'EUR'), '12.50 EUR');
  assert.equal(formatAmount(7300, 'GBP'), '73');
  assert.equal(formatAmount(3650, 'GBP'), '36.50');
});

test('every currency sums to zero; broken data is caught', () => {
  const trip = { members, settlements: [], expenses: [even('a', 'you', 'EUR', 1000), even('b', 'leo', 'USD', 7)] };
  for (const group of balances(trip)) assert.equal([...group.net.values()].reduce((sum, value) => sum + value, 0), 0);
  const broken = { members, settlements: [], expenses: [{ id: 'x', payerId: 'you', currency: 'EUR', amount: 100, shares: [{ memberId: 'maya', share: 90 }] }] };
  assert.throws(() => balances(broken), /Unbalanced/);
  assert.deepEqual(suggestTransfers(new Map(), ['you']), []);
});

test('the expense form checks participants and exact shares', () => {
  assert.deepEqual(sharesFor({ amount: 100, split: 'equal', participants: [], exact: {} }, members), { error: 'selectTraveler' });
  assert.deepEqual(sharesFor({ amount: 100, split: 'exact', participants: ['you', 'maya'], exact: { you: 60, maya: 30 } }, members), { error: 'sharesMustAdd' });
  assert.deepEqual(sharesFor({ amount: 90, split: 'exact', participants: ['maya', 'you'], exact: { you: 60, maya: 30 } }, members).shares,
    [{ memberId: 'you', share: 60 }, { memberId: 'maya', share: 30 }]);
});

test('paid by: per member and currency, trip currency first, payments ignored', () => {
  const trip = { members, settlements: [{ id: 's', fromId: 'leo', toId: 'you', currency: 'EUR', amount: 500 }], expenses: [
    even('a', 'maya', 'USD', 3600), even('b', 'you', 'GBP', 3000), even('c', 'you', 'EUR', 9000), even('d', 'you', 'EUR', 1000), even('e', 'you', 'AUD', 200)] };
  assert.deepEqual(paidBy(trip, 'EUR'), [
    { memberId: 'you', amounts: [{ currency: 'EUR', amount: 10000 }, { currency: 'AUD', amount: 200 }, { currency: 'GBP', amount: 3000 }] },
    { memberId: 'maya', amounts: [{ currency: 'USD', amount: 3600 }] }]);
  assert.deepEqual(paidBy({ members, expenses: [] }, 'EUR'), []);
});
