export const id = () => crypto.randomUUID();

// Starting currency for a new trip; each amount can still use its own currency.
export const DEFAULT_CURRENCY = 'EUR';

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
