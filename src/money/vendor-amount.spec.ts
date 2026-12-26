import { describe, expect, it } from 'vitest';
import { Currency } from './currency.js';
import { MoneyError } from './integer-math.js';
import { readVendorAmount } from './vendor-amount.js';

describe('R30: a vendor price is read exactly and is never zero', () => {
  it.each([
    ['523.45', 52_345],
    ['523.454', 52_345],
    ['523.455', 52_346],
    ['523', 52_300],
    ['0.5', 50],
  ])('%s USD is %i cents', (text, cents) => {
    expect(readVendorAmount(text, Currency.Usd)).toEqual({ amount: cents, currency: Currency.Usd });
  });

  it.each(['0', '0.001', '-1', '1e3', 'n/a', ''])('refuses %j', (text) => {
    expect(() => readVendorAmount(text, Currency.Usd)).toThrow(MoneyError);
  });
});
