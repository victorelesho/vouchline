import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Commodity } from '../../entities/domains/commodities/commodity.enum.js';
import { CommodityPrice, type CommodityPriceDocument } from '../../entities/domains/prices/commodity-price.schema.js';
import { CommodityReferencePrice, type CommodityReferencePriceDocument } from '../../entities/domains/prices/commodity-reference-price.schema.js';
import { PriceObservation, type PriceObservationDocument } from '../../entities/domains/prices/price-observation.schema.js';
import { ExchangeRate, type ExchangeRateDocument } from '../../entities/domains/prices/exchange-rate.schema.js';
import { Currency } from '../../money/currency.js';
import { businessCalendarDate } from '../../time/business-day.js';
import { ClockService } from '../../time/clock.service.js';
import { PriceStatus } from './price-policy.js';
import {
  nairaPerTonne,
  toMarketPriceView,
  toRateView,
  type CommodityPriceLean,
  type CommodityReferencePriceLean,
  type ExchangeRateLean,
  type MarketPriceView,
  type PriceObservationLean,
  type PricePoint,
  toPricePoint,
  type RateView,
} from './price-views.js';

/** How many points of history a screen gets. */
export const HISTORY_POINT_LIMIT = 24;

export interface PricesView {
  prices: MarketPriceView[];
  /** The USD to NGN rate used for converted prices; null until one has been fetched. */
  rate: RateView | null;
}

/** Reads prices and rates for the screens and for the alert rules, so "current", "outdated" and "unavailable" are decided in one place. */
@Injectable()
export class PriceReader {
  constructor(
    @InjectModel(CommodityPrice.name) private readonly prices: Model<CommodityPriceDocument>,
    @InjectModel(ExchangeRate.name) private readonly rates: Model<ExchangeRateDocument>,
    @InjectModel(CommodityReferencePrice.name) private readonly referencePrices: Model<CommodityReferencePriceDocument>,
    @InjectModel(PriceObservation.name) private readonly observations: Model<PriceObservationDocument>,
    private readonly clock: ClockService,
  ) {}

  private async usdToNgn(): Promise<ExchangeRateLean | null> {
    return this.rates.findOne({ from: Currency.Usd, to: Currency.Ngn }).lean<ExchangeRateLean>();
  }

  /** The last points of a commodity's history, oldest first. */
  private async historyOf(commodity: Commodity): Promise<PricePoint[]> {
    const recent = await this.observations.find({ commodity }).sort({ observedDate: -1, _id: -1 }).limit(HISTORY_POINT_LIMIT).lean<PriceObservationLean[]>();
    return recent.reverse().map(toPricePoint);
  }

  async priceOf(commodity: Commodity): Promise<MarketPriceView> {
    const [price, rate, history, reference] = await Promise.all([
      this.prices.findOne({ commodity }).lean<CommodityPriceLean>(),
      this.usdToNgn(),
      this.historyOf(commodity),
      this.referencePrices.findOne({ commodity }).sort({ _id: 1 }).lean<CommodityReferencePriceLean>(),
    ]);
    return toMarketPriceView(commodity, price, rate, businessCalendarDate(this.clock.now()), this.clock.now(), history, reference);
  }

  async all(): Promise<PricesView> {
    const [found, rate, references] = await Promise.all([this.prices.find().lean<CommodityPriceLean[]>(), this.usdToNgn(), this.referencePrices.find().sort({ _id: 1 }).lean<CommodityReferencePriceLean[]>()]);
    const referenceByCommodity = new Map<string, CommodityReferencePriceLean>();
    for (const reference of references) if (!referenceByCommodity.has(reference.commodity)) referenceByCommodity.set(reference.commodity, reference);
    const today = businessCalendarDate(this.clock.now());
    const now = this.clock.now();
    const byCommodity = new Map(found.map((price) => [price.commodity, price]));
    const histories = await Promise.all(Object.values(Commodity).map((commodity) => this.historyOf(commodity)));
    return {
      prices: Object.values(Commodity).map((commodity, index) => toMarketPriceView(commodity, byCommodity.get(commodity) ?? null, rate, today, now, histories[index], referenceByCommodity.get(commodity) ?? null)),
      rate: rate ? toRateView(rate, now) : null,
    };
  }

  /**
   * The naira price per tonne the alert rules may use (R40): only a current price, and for a converted one only
   * with a current rate. An outdated or unavailable price gives null, so no alert comes from it.
   */
  async usableNairaPrice(commodity: Commodity): Promise<{ view: MarketPriceView; naira: NonNullable<ReturnType<typeof nairaPerTonne>> } | null> {
    const view = await this.priceOf(commodity);
    if (view.status !== PriceStatus.Current) return null;
    if (view.estimate && view.estimate.rate.status !== PriceStatus.Current) return null;
    const naira = nairaPerTonne(view);
    return naira ? { view, naira } : null;
  }
}
