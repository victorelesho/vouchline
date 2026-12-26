import { CURRENCY_EXPONENT, type Currency } from './currency.js';
import { MoneyError, divideRounded, readCanonicalDecimal, toSafeInteger } from './integer-math.js';
import type { Money } from './money.js';

/**
 * A price a vendor reports with more decimals than the currency has (a USD price of 523.454). It is read from
 * the decimal text with no floating point and rounded once, half away from zero, into minor units. Used only at
 * the vendor boundary: what people type is never rounded (README sec. 5.9).
 */
export function readVendorAmount(text: string, currency: Currency): Money {
  const exponent = CURRENCY_EXPONENT[currency];
  const { whole, fraction } = readCanonicalDecimal(text, 12);
  const digits = BigInt(`${whole}${fraction}`);
  const excess = fraction.length - exponent;
  const minor = excess <= 0 ? digits * 10n ** BigInt(-excess) : divideRounded(digits, 10n ** BigInt(excess));
  const amount = toSafeInteger(minor);
  if (amount === 0) throw new MoneyError('A price cannot be zero.');
  return { amount, currency };
}
