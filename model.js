export const id = () => crypto.randomUUID();

export function totals(trip) {
  const bookings = trip.bookings.reduce((sum, item) => sum + (item.cost ?? 0), 0);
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
