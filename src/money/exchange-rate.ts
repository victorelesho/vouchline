import { CURRENCY_EXPONENT, type Currency } from './currency.js';
import { MoneyError, divideRounded, isSafeWholeNumber, readCanonicalDecimal, toSafeInteger } from './integer-math.js';
import type { Money } from './money.js';

/** More fraction digits than this in a reported rate is refused rather than rounded. */
const MAX_RATE_FRACTION_DIGITS = 8;

/**
 * A rate as a ratio of two whole numbers (README sec. 5): `numerator / denominator` units of the target
 * currency's main unit for one main unit of the source currency. Never a float.
 */
export interface RateRatio {
  numerator: number;
  denominator: number;
}

/** Reads a rate as the source wrote it (`"1520.31"`) into a ratio, without floating point. */
export function parseRateRatio(text: string): RateRatio {
  const { whole, fraction } = readCanonicalDecimal(text, MAX_RATE_FRACTION_DIGITS);
  const numerator = Number(`${whole}${fraction}`);
  const denominator = Number(`1${'0'.repeat(fraction.length)}`);
  if (!isSafeWholeNumber(numerator) || numerator === 0) throw new MoneyError('A rate must be a positive number.');
  return { numerator, denominator };
}

/**
 * Converts money between currencies with a rate, rounding once at the end. The two currencies' minor-unit
 * sizes are taken from `CURRENCY_EXPONENT`, never assumed.
 */
export function convertMoney(value: Money, rate: RateRatio, to: Currency): Money {
  if (!isSafeWholeNumber(rate.numerator) || !isSafeWholeNumber(rate.denominator) || rate.numerator <= 0 || rate.denominator <= 0) {
    throw new MoneyError('A rate needs a positive whole numerator and denominator.');
  }
  const fromExponent = CURRENCY_EXPONENT[value.currency];
  const toExponent = CURRENCY_EXPONENT[to];
  const numerator = BigInt(value.amount) * BigInt(rate.numerator) * 10n ** BigInt(toExponent);
  const denominator = BigInt(rate.denominator) * 10n ** BigInt(fromExponent);
  return { amount: toSafeInteger(divideRounded(numerator, denominator)), currency: to };
}
