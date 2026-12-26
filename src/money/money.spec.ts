import { describe, expect, it } from 'vitest';
import { Currency } from './currency.js';
import { MoneyError, divideRounded } from './integer-math.js';
import {
  addMoney,
  compareMoney,
  formatMoneyDecimal,
  money,
  multiplyByBasisPoints,
  multiplyByRatio,
  parseMoney,
  subtractMoney,
  sumMoney,
} from './money.js';

const ngn = (amount: number) => money(amount, Currency.Ngn);

describe('R19 money is exact integers in minor units', () => {
  it('reads a typed amount into minor units without floats', () => {
    expect(parseMoney('100000000', Currency.Ngn)).toEqual({ amount: 10_000_000_000, currency: 'NGN' });
    expect(parseMoney('1250000.5', Currency.Ngn).amount).toBe(125_000_050);
    expect(parseMoney('0.07', Currency.Ngn).amount).toBe(7);
    expect(parseMoney('0', Currency.Ngn).amount).toBe(0);
  });

  it('refuses more decimals than the currency allows instead of rounding', () => {
    expect(() => parseMoney('1.005', Currency.Ngn)).toThrow(MoneyError);
  });

  it.each(['', ' 1', '1 ', '-1', '+1', '1e3', '1,000', '1.', '.5', '01', 'abc', '1..2'])(
    'refuses the non-canonical amount %j',
    (input) => {
      expect(() => parseMoney(input, Currency.Ngn)).toThrow(MoneyError);
    },
  );

  it('formats an amount by shifting the decimal point as text', () => {
    expect(formatMoneyDecimal(ngn(7))).toBe('0.07');
    expect(formatMoneyDecimal(ngn(10_000_000_000))).toBe('100000000.00');
    expect(formatMoneyDecimal(ngn(125_000_050))).toBe('1250000.50');
  });

  it('round-trips an amount above 2^31-1 exactly', () => {
    const big = parseMoney('21474836.48', Currency.Ngn);
    expect(big.amount).toBeGreaterThan(2 ** 31 - 1);
    expect(parseMoney(formatMoneyDecimal(big), Currency.Ngn)).toEqual(big);
    const huge = parseMoney('90071992547409.91', Currency.Ngn);
    expect(huge.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => parseMoney('90071992547409.92', Currency.Ngn)).toThrow(MoneyError);
  });
});

describe('R16 totals are sums, mixed currencies are refused', () => {
  it('adds and sums exactly (Investor A: 100m + 50m)', () => {
    expect(addMoney(ngn(10_000_000_000), ngn(5_000_000_000)).amount).toBe(15_000_000_000);
    expect(sumMoney([], Currency.Ngn).amount).toBe(0);
    expect(sumMoney([ngn(1), ngn(2), ngn(3)], Currency.Ngn).amount).toBe(6);
  });

  it('refuses to combine different currencies', () => {
    const usd = money(100, Currency.Usd);
    expect(() => addMoney(ngn(1), usd)).toThrow(MoneyError);
    expect(() => subtractMoney(ngn(1), usd)).toThrow(MoneyError);
    expect(() => compareMoney(ngn(1), usd)).toThrow(MoneyError);
    expect(() => sumMoney([ngn(1), usd], Currency.Ngn)).toThrow(MoneyError);
  });

  it('refuses a sum that is not a safe integer', () => {
    expect(() => addMoney(ngn(Number.MAX_SAFE_INTEGER), ngn(1))).toThrow(MoneyError);
  });
});

describe('R17 no negative amounts', () => {
  it('subtracts down to zero but never below', () => {
    expect(subtractMoney(ngn(10_000_000_000), ngn(2_000_000_000)).amount).toBe(8_000_000_000);
    expect(subtractMoney(ngn(5), ngn(5)).amount).toBe(0);
    expect(() => subtractMoney(ngn(4), ngn(5))).toThrow(MoneyError);
  });

  it('refuses a negative or fractional amount at construction', () => {
    expect(() => money(-1, Currency.Ngn)).toThrow(MoneyError);
    expect(() => money(1.5, Currency.Ngn)).toThrow(MoneyError);
    expect(() => money(Number.MAX_SAFE_INTEGER + 1, Currency.Ngn)).toThrow(MoneyError);
  });
});

describe('rounding once, half away from zero, in integers', () => {
  it('rounds halves away from zero for positive and negative values', () => {
    expect(divideRounded(5n, 2n)).toBe(3n);
    expect(divideRounded(-5n, 2n)).toBe(-3n);
    expect(divideRounded(4n, 3n)).toBe(1n);
    expect(divideRounded(-4n, 3n)).toBe(-1n);
    expect(divideRounded(1n, 2n)).toBe(1n);
  });

  it('applies a basis-point rate with one rounding (10.5% of 0.01 rounds to 0, of 0.05 to 1)', () => {
    expect(multiplyByBasisPoints(ngn(10_000_000_000), 1000).amount).toBe(1_000_000_000);
    expect(multiplyByBasisPoints(ngn(1), 5000).amount).toBe(1);
    expect(multiplyByBasisPoints(ngn(1), 4999).amount).toBe(0);
  });

  it('keeps a product above 2^53 exact when the final result fits', () => {
    // 2^52 x 4 overflows a double before the division, but the result is 2^52 x 4 / 10000.
    const value = ngn(2 ** 52);
    const result = multiplyByRatio(value, 4, 4);
    expect(result.amount).toBe(2 ** 52);
    expect(multiplyByRatio(ngn(Number.MAX_SAFE_INTEGER), 1000, 1000).amount).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('throws when the final result is not a safe integer', () => {
    expect(() => multiplyByRatio(ngn(Number.MAX_SAFE_INTEGER), 2, 1)).toThrow(MoneyError);
  });

  it('refuses a bad rate or ratio', () => {
    expect(() => multiplyByBasisPoints(ngn(1), -1)).toThrow(MoneyError);
    expect(() => multiplyByBasisPoints(ngn(1), 1.5)).toThrow(MoneyError);
    expect(() => multiplyByRatio(ngn(1), 1, 0)).toThrow(MoneyError);
    expect(() => divideRounded(1n, 0n)).toThrow(MoneyError);
  });
});

describe('ratioInBasisPoints', () => {
  it('says how large one amount is against another, rounded once', async () => {
    const { ratioInBasisPoints } = await import('./money.js');
    expect(ratioInBasisPoints({ amount: 1_100_000, currency: Currency.Ngn }, { amount: 1_200_000, currency: Currency.Ngn })).toBe(9167);
    expect(ratioInBasisPoints({ amount: 5, currency: Currency.Ngn }, { amount: 5, currency: Currency.Ngn })).toBe(10_000);
    expect(() => ratioInBasisPoints({ amount: 1, currency: Currency.Usd }, { amount: 1, currency: Currency.Ngn })).toThrow();
  });
});

describe('isBelowByMoreThan', () => {
  it('compares exactly, so one unit past the line counts and the line itself does not', async () => {
    const { isBelowByMoreThan } = await import('./money.js');
    const ref = { amount: 120_000_000, currency: Currency.Ngn };
    expect(isBelowByMoreThan({ amount: 108_000_000, currency: Currency.Ngn }, ref, 1000)).toBe(false);
    expect(isBelowByMoreThan({ amount: 107_999_999, currency: Currency.Ngn }, ref, 1000)).toBe(true);
    expect(isBelowByMoreThan({ amount: 130_000_000, currency: Currency.Ngn }, ref, 1000)).toBe(false);
  });
});

describe('differenceOf', () => {
  it('gives a size and a direction, never a negative amount', async () => {
    const { differenceOf } = await import('./money.js');
    const n = (amount: number) => ({ amount, currency: Currency.Ngn });
    expect(differenceOf(n(500), n(200))).toEqual({ amount: n(300), direction: 'UP' });
    expect(differenceOf(n(200), n(500))).toEqual({ amount: n(300), direction: 'DOWN' });
    expect(differenceOf(n(7), n(7))).toEqual({ amount: n(0), direction: 'NONE' });
  });
});
