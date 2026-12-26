import { describe, expect, it } from 'vitest';
import { Currency } from './currency.js';
import { convertMoney, parseRateRatio } from './exchange-rate.js';
import { MoneyError } from './integer-math.js';

describe('README sec. 5: exchange rates are integer ratios', () => {
  it('reads a decimal rate as written, with no floating point', () => {
    expect(parseRateRatio('1520.31')).toEqual({ numerator: 152031, denominator: 100 });
    expect(parseRateRatio('1500')).toEqual({ numerator: 1500, denominator: 1 });
    expect(parseRateRatio('0.00065789')).toEqual({ numerator: 65789, denominator: 100_000_000 });
  });

  it.each(['0', '0.0', '-3', '1e5', '1,520.3', '1520.123456789', '', 'abc'])('refuses %j', (text) => {
    expect(() => parseRateRatio(text)).toThrow(MoneyError);
  });

  it('converts USD cents to NGN kobo exactly and rounds once, half away from zero', () => {
    // USD 500.00 a tonne at 1520.31 NGN per USD is NGN 760,155.00.
    expect(convertMoney({ amount: 50_000, currency: Currency.Usd }, parseRateRatio('1520.31'), Currency.Ngn)).toEqual({ amount: 76_015_500, currency: Currency.Ngn });
    // A half kobo rounds up: 1 cent at 0.5 NGN per USD is 0.5 kobo.
    expect(convertMoney({ amount: 1, currency: Currency.Usd }, parseRateRatio('0.5'), Currency.Ngn).amount).toBe(1);
  });

  it('throws instead of losing precision when the result is too large to hold', () => {
    expect(() => convertMoney({ amount: Number.MAX_SAFE_INTEGER, currency: Currency.Usd }, parseRateRatio('1500'), Currency.Ngn)).toThrow(MoneyError);
  });
});
