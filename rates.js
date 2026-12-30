// Rough exchange rates, used only to size the "Who paid" bars so different currencies can sit on one bar.
// Never used for balances, splits or settling: the ledger keeps every currency separate.
// European Central Bank reference rates via frankfurter.dev, units per 1 US dollar, fixed on RATES_DATE.
import { currencyDigits } from './model.js';

export const RATES_DATE = '2026-12-30';
const PER_USD = {
  USD: 1, AUD: 1.5448, BRL: 5.6718, CAD: 1.4441, CHF: 0.86911, CNY: 6.6621, CZK: 23.109, DKK: 7.0546, EUR: 0.94366,
  GBP: 0.78747, HKD: 7.8416, HUF: 343.0, IDR: 18501, ILS: 3.3227, INR: 93.68, ISK: 127.58, JPY: 162.53, KRW: 1333.4,
  MXN: 19.9283, MYR: 4.1675, NOK: 10.0241, NZD: 1.8693, PHP: 64.334, PLN: 4.1894, RON: 5.0483, SEK: 10.5997,
  SGD: 1.3023, THB: 34.005, TRY: 51.702, ZAR: 17.9399
};

// An amount in minor units as rough US dollars, or null when the currency has no rate here.
export function roughUsd(amount, currency) {
  const rate = PER_USD[currency];
  return rate ? amount / 10 ** currencyDigits(currency) / rate : null;
}
