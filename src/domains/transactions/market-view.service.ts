import { Injectable } from '@nestjs/common';
import { Currency } from '../../money/currency.js';
import { differenceOf, money, ratioInBasisPoints, type Difference, type Money } from '../../money/money.js';
import { priceForVolume, volume } from '../../money/volume.js';
import { PriceReader } from '../prices/price-reader.service.js';
import { nairaPerTonne, type MarketPriceView } from '../prices/price-views.js';
import { VerificationReader } from './reports/verification-reader.service.js';
import type { TransactionLean } from './transaction-views.js';

/** What the market price says about one transaction (README sec. 5, R28 to R31). All figures are worked out here, never by a client. */
export interface MarketView {
  /** The commodity's price, labelled and with its status. */
  price: MarketPriceView;
  /** The market price in naira per tonne when one can be worked out (an estimate when converted); null otherwise. */
  marketPerTonne: Money | null;
  /** Market against the projected selling price, in basis points (10000 is equal); null when there is no usable market price. */
  marketVsProjectedBasisPoints: number | null;
  /** Projected selling price against procurement price, in basis points. */
  projectedVsProcurementBasisPoints: number;
  /** (selling - procurement) x verified volume, using the transaction's own projected prices; null until a volume is verified. */
  estimatedMargin: Difference | null;
  /**
   * Price exposure: the market value of the verified volume against its projected value. UP means the market is above
   * the projection; DOWN means below. Null until a volume is verified, or without a usable market price.
   */
  priceExposure: { marketValue: Money; projectedValue: Money; difference: Difference } | null;
}

@Injectable()
export class MarketViewService {
  constructor(
    private readonly prices: PriceReader,
    private readonly verification: VerificationReader,
  ) {}

  async forTransaction(transaction: TransactionLean): Promise<MarketView> {
    const [price, verified] = await Promise.all([this.prices.priceOf(transaction.commodity), this.verification.factsOf(transaction._id)]);
    const procurement = money(transaction.procurementPriceAmount, transaction.currency);
    const projected = money(transaction.projectedSellingPriceAmount, transaction.currency);
    const market = transaction.currency === Currency.Ngn ? nairaPerTonne(price) : null;
    const verifiedVolume = verified.verifiedKilograms === null ? null : volume(verified.verifiedKilograms);
    return {
      price,
      marketPerTonne: market,
      marketVsProjectedBasisPoints: market ? ratioInBasisPoints(market, projected) : null,
      projectedVsProcurementBasisPoints: ratioInBasisPoints(projected, procurement),
      estimatedMargin: verifiedVolume ? differenceOf(priceForVolume(projected, verifiedVolume), priceForVolume(procurement, verifiedVolume)) : null,
      priceExposure:
        verifiedVolume && market
          ? (() => {
              const marketValue = priceForVolume(market, verifiedVolume);
              const projectedValue = priceForVolume(projected, verifiedVolume);
              return { marketValue, projectedValue, difference: differenceOf(marketValue, projectedValue) };
            })()
          : null,
    };
  }
}
