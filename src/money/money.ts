import { CURRENCY_EXPONENT, type Currency } from './currency.js';
import {
  MoneyError,
  divideRounded,
  isSafeWholeNumber,
  readCanonicalDecimal,
  toSafeInteger,
} from './integer-math.js';

/** Money is always an integer in the currency's minor unit plus its ISO 4217 code. */
export interface Money {
  amount: number;
  currency: Currency;
}

const BASIS_POINTS = 10_000n;

/** Builds money from minor units. The amount must be a safe, non-negative integer. */
export function money(amount: number, currency: Currency): Money {
  if (!isSafeWholeNumber(amount)) throw new MoneyError('An amount must be a whole number of minor units.');
  if (amount < 0) throw new MoneyError('An amount cannot be negative.');
  return { amount, currency };
}

/**
 * Reads what a person typed (`"1250000.50"`) into minor units, with no
 * floating-point parsing. More decimals than the currency allows is refused,
 * never rounded.
 */
export function parseMoney(input: string, currency: Currency): Money {
  const exponent = CURRENCY_EXPONENT[currency];
  const { whole, fraction } = readCanonicalDecimal(input, exponent);
  const minor = BigInt(whole) * 10n ** BigInt(exponent) + BigInt(fraction.padEnd(exponent, '0') || '0');
  return { amount: toSafeInteger(minor), currency };
}

/** The canonical decimal string for an amount, made by shifting the decimal point as text. */
export function formatMoneyDecimal(value: Money): string {
  const exponent = CURRENCY_EXPONENT[value.currency];
  if (exponent === 0) return String(value.amount);
  const digits = String(value.amount).padStart(exponent + 1, '0');
  return `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new MoneyError('Amounts in different currencies cannot be combined.');
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: toSafeInteger(BigInt(a.amount) + BigInt(b.amount)), currency: a.currency };
}

/** The total of several amounts, all in one currency. An empty list needs the currency. */
export function sumMoney(values: readonly Money[], currency: Currency): Money {
  let total = 0n;
  for (const value of values) {
    if (value.currency !== currency) throw new MoneyError('Amounts in different currencies cannot be combined.');
    total += BigInt(value.amount);
  }
  return { amount: toSafeInteger(total), currency };
}

/** `a` minus `b`. A negative result is refused: no negative amounts exist (README, Decisions). */
export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  const result = BigInt(a.amount) - BigInt(b.amount);
  if (result < 0n) throw new MoneyError('The result would be negative.');
  return { amount: toSafeInteger(result), currency: a.currency };
}

/** Applies a rate held in basis points (1% = 100). Rounds once, half away from zero. */
export function multiplyByBasisPoints(value: Money, basisPoints: number): Money {
  if (!isSafeWholeNumber(basisPoints) || basisPoints < 0) throw new MoneyError('A rate must be a whole number of basis points.');
  const product = BigInt(value.amount) * BigInt(basisPoints);
  return { amount: toSafeInteger(divideRounded(product, BASIS_POINTS)), currency: value.currency };
}

/**
 * `value` times `numerator` over `denominator`, in integers, rounding once at
 * the end. The product is held as a `BigInt`, so it cannot overflow on the way.
 */
export function multiplyByRatio(value: Money, numerator: number, denominator: number): Money {
  if (!isSafeWholeNumber(numerator) || !isSafeWholeNumber(denominator) || numerator < 0 || denominator <= 0) {
    throw new MoneyError('A ratio needs a whole numerator and a positive whole denominator.');
  }
  const product = BigInt(value.amount) * BigInt(numerator);
  return { amount: toSafeInteger(divideRounded(product, BigInt(denominator))), currency: value.currency };
}

/**
 * How large `a` is as a share of `b`, in basis points, rounded once (10000 is equal). Both must be in the same
 * currency. A ratio is never negative, so it needs no direction (CLAUDE.md sec. 2).
 */
export function ratioInBasisPoints(a: Money, b: Money): number {
  if (a.currency !== b.currency) throw new MoneyError('Money in different currencies cannot be compared.');
  if (b.amount === 0) throw new MoneyError('Cannot compare with zero.');
  return toSafeInteger(divideRounded(BigInt(a.amount) * BASIS_POINTS, BigInt(b.amount)));
}

/** True when `value` is more than `basisPoints` below `reference`, compared exactly (no rounding), in the same currency. */
export function isBelowByMoreThan(value: Money, reference: Money, basisPoints: number): boolean {
  if (value.currency !== reference.currency) throw new MoneyError('Money in different currencies cannot be compared.');
  return BigInt(value.amount) * BASIS_POINTS < BigInt(reference.amount) * (BASIS_POINTS - BigInt(basisPoints));
}

export function isZeroMoney(value: Money): boolean {
  return value.amount === 0;
}

export function compareMoney(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amount === b.amount ? 0 : a.amount < b.amount ? -1 : 1;
}

/** Which way a difference between two amounts goes: `UP` when the first is larger, `DOWN` when it is smaller. */
export type Direction = 'UP' | 'DOWN' | 'NONE';

/** A difference that can go either way, held as a size (never negative) plus a direction (CLAUDE.md sec. 2, sec. 5.9). */
export interface Difference {
  amount: Money;
  direction: Direction;
}

/** `a` minus `b`, as a size and a direction. Both must be in the same currency. */
export function differenceOf(a: Money, b: Money): Difference {
  if (a.currency !== b.currency) throw new MoneyError('Money in different currencies cannot be compared.');
  if (a.amount === b.amount) return { amount: { amount: 0, currency: a.currency }, direction: 'NONE' };
  const larger = a.amount > b.amount;
  const size = BigInt(larger ? a.amount : b.amount) - BigInt(larger ? b.amount : a.amount);
  return { amount: { amount: toSafeInteger(size), currency: a.currency }, direction: larger ? 'UP' : 'DOWN' };
}
