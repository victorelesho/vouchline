import { describe, expect, it } from 'vitest';
import { Currency } from '../../money/currency.js';
import { MoneyError } from '../../money/integer-math.js';
import { money } from '../../money/money.js';
import { positionExposure, sumExposure, zeroExposure } from './exposure.js';

const ngn = (naira: number) => money(naira * 100, Currency.Ngn);

describe('R16 outstanding = position capital - repayments; exposure is the sum across positions', () => {
  it('one position: Alpha, NGN 100m deployed and NGN 20m repaid leaves NGN 80m', () => {
    expect(positionExposure({ capital: ngn(100_000_000), repaid: ngn(20_000_000) })).toEqual({
      deployed: ngn(100_000_000),
      repaid: ngn(20_000_000),
      outstanding: ngn(80_000_000),
    });
  });

  it("Investor A's exposure is NGN 130m across Alpha (NGN 80m outstanding) and Horizon (NGN 50m)", () => {
    const total = sumExposure([
      { capital: ngn(100_000_000), repaid: ngn(20_000_000) },
      { capital: ngn(50_000_000), repaid: ngn(0) },
    ]);
    expect(total.outstanding).toEqual(ngn(130_000_000));
    expect(total.deployed).toEqual(ngn(150_000_000));
    expect(total.repaid).toEqual(ngn(20_000_000));
  });

  it('is zero with no positions', () => {
    expect(sumExposure([])).toEqual(zeroExposure());
  });

  it('R17: a position cannot have repaid more than its capital', () => {
    expect(() => positionExposure({ capital: ngn(10), repaid: ngn(11) })).toThrow(MoneyError);
  });
});
