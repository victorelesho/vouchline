import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Commodity } from '../../entities/domains/commodities/commodity.enum.js';
import { Currency } from '../../money/currency.js';
import { PriceStatus } from '../prices/price-policy.js';
import type { PriceReader } from '../prices/price-reader.service.js';
import type { MarketPriceView } from '../prices/price-views.js';
import { MarketViewService } from './market-view.service.js';
import type { VerificationReader } from './reports/verification-reader.service.js';
import type { TransactionLean } from './transaction-views.js';

const ngn = (amount: number) => ({ amount, currency: Currency.Ngn });

const priceView = (perTonne: number | null): MarketPriceView => ({
  commodity: Commodity.Sesame,
  commodityName: 'Sesame',
  status: perTonne === null ? PriceStatus.Unavailable : PriceStatus.Current,
  kind: null,
  label: perTonne === null ? null : 'MANUAL',
  price: perTonne === null ? null : ngn(perTonne),
  basis: null,
  sourceName: null,
  observedDate: null,
  updatedDateTime: null,
  estimate: null,
  settable: true,
  history: [],
  crossCheck: null,
});

/** The README's Alpha: procurement N1,000,000 and projected selling N1,250,000 a tonne, 100 t expected. */
const alpha = {
  _id: new Types.ObjectId(),
  commodity: Commodity.Sesame,
  currency: Currency.Ngn,
  procurementPriceAmount: 100_000_000,
  projectedSellingPriceAmount: 125_000_000,
} as unknown as TransactionLean;

const serviceWith = (perTonne: number | null, verifiedKilograms: number | null) =>
  new MarketViewService(
    { priceOf: async () => priceView(perTonne) } as unknown as PriceReader,
    { factsOf: async () => ({ verifiedKilograms }) } as unknown as VerificationReader,
  );

describe('README sec. 5: margin and price exposure are worked out on the backend', () => {
  it('the README walkthrough: 80 t verified at a N250,000 margin a tonne is N20,000,000', async () => {
    const view = await serviceWith(120_000_000, 80_000).forTransaction(alpha);
    expect(view.estimatedMargin).toEqual({ amount: ngn(2_000_000_000), direction: 'UP' });
    expect(view.projectedVsProcurementBasisPoints).toBe(12_500);
  });

  it('price exposure compares the market value of the verified volume with its projected value, with a direction', async () => {
    const below = await serviceWith(120_000_000, 80_000).forTransaction(alpha);
    // 80 t at N1,200,000 is N96,000,000 against N100,000,000 projected: N4,000,000 below.
    expect(below.priceExposure).toEqual({ marketValue: ngn(9_600_000_000), projectedValue: ngn(10_000_000_000), difference: { amount: ngn(400_000_000), direction: 'DOWN' } });
    expect(below.marketVsProjectedBasisPoints).toBe(9600);
    const above = await serviceWith(130_000_000, 80_000).forTransaction(alpha);
    expect(above.priceExposure?.difference).toEqual({ amount: ngn(400_000_000), direction: 'UP' });
  });

  it('shows no margin or exposure before a volume is verified, and no exposure without a usable market price', async () => {
    const unverified = await serviceWith(120_000_000, null).forTransaction(alpha);
    expect(unverified.estimatedMargin).toBeNull();
    expect(unverified.priceExposure).toBeNull();
    const unpriced = await serviceWith(null, 80_000).forTransaction(alpha);
    expect(unpriced).toMatchObject({ marketPerTonne: null, marketVsProjectedBasisPoints: null, priceExposure: null });
    expect(unpriced.estimatedMargin).toEqual({ amount: ngn(2_000_000_000), direction: 'UP' });
  });

  it('a loss-making projection is a DOWN margin, never a negative amount', async () => {
    const losing = { ...alpha, projectedSellingPriceAmount: 90_000_000 } as unknown as TransactionLean;
    const view = await serviceWith(null, 80_000).forTransaction(losing);
    expect(view.estimatedMargin).toEqual({ amount: ngn(800_000_000), direction: 'DOWN' });
  });
});
