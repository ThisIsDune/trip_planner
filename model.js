export const id = () => crypto.randomUUID();

export const fullShare = 10000;
export const wholeSharePercent = booking => Math.round((booking?.share ?? fullShare) / 100);

export function shareBasisPoints(input) {
  if (!/^\d+$/.test(input) || Number(input) > 100) throw new RangeError();
  return Number(input) * 100;
}

export function bookingShare(booking) {
  if (booking.cost == null) return null;
  const share = BigInt(wholeSharePercent(booking));
  return Number((BigInt(booking.cost) * share + 50n) / 100n);
}

export function totals(trip) {
  const bookings = trip.bookings.reduce((sum, item) => sum + (bookingShare(item) ?? 0), 0);
  const expenses = trip.expenses.reduce((sum, item) => sum + item.amount, 0);
  return { bookings, expenses, total: bookings + expenses, remaining: trip.budget == null ? null : trip.budget - bookings - expenses };
}

export function currencyDigits(currency) {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
}

export function minorUnits(input, currency) {
  if (input === '') return null;
  const digits = currencyDigits(currency);
  const [whole, fraction = ''] = input.split('.');
  if (!/^\d*(\.\d+)?$/.test(input) || fraction.length > digits) throw new RangeError();
  const amount = Number(whole + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(amount) || amount > 1000000000000) throw new RangeError();
  return amount;
}
