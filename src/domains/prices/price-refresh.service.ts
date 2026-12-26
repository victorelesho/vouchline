import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { CommodityPrice, type CommodityPriceDocument } from '../../entities/domains/prices/commodity-price.schema.js';
import { PriceObservation, type PriceObservationDocument } from '../../entities/domains/prices/price-observation.schema.js';
import { ExchangeRate, type ExchangeRateDocument } from '../../entities/domains/prices/exchange-rate.schema.js';
import { PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import { parseRateRatio } from '../../money/exchange-rate.js';
import { AppLogger } from '../../logging/app-logger.service.js';
import { ClockService } from '../../time/clock.service.js';
import { EXCHANGE_RATE_SOURCE, PRICE_SOURCES, type ExchangeRateSource, type PriceSource, type ReportedPrice } from './sources/price-source.js';

const DUPLICATE_KEY = 11000;

export interface RefreshOutcome {
  /** Source ids that gave fresh data. */
  refreshed: string[];
  /** Source ids that failed; their last good values stay, marked outdated (R30). */
  failed: string[];
}

/**
 * Brings the stored prices and rate up to date from the sources (README sec. 5). A failure never overwrites the
 * last good value: it only records that the refresh failed, so the value shows as outdated (R30). Running it
 * twice, or on two instances at once, gives the same stored values.
 */
@Injectable()
export class PriceRefreshService {
  constructor(
    @InjectModel(CommodityPrice.name) private readonly prices: Model<CommodityPriceDocument>,
    @InjectModel(ExchangeRate.name) private readonly rates: Model<ExchangeRateDocument>,
    @InjectModel(PriceObservation.name) private readonly observations: Model<PriceObservationDocument>,
    @Inject(PRICE_SOURCES) private readonly sources: readonly PriceSource[],
    @Inject(EXCHANGE_RATE_SOURCE) private readonly rateSource: ExchangeRateSource,
    private readonly clock: ClockService,
    private readonly logger: AppLogger,
  ) {}

  async refreshAll(): Promise<RefreshOutcome> {
    const outcome: RefreshOutcome = { refreshed: [], failed: [] };
    for (const source of this.sources) {
      (await this.refreshPrices(source) ? outcome.refreshed : outcome.failed).push(source.id);
    }
    (await this.refreshRate() ? outcome.refreshed : outcome.failed).push(this.rateSource.id);
    return outcome;
  }

  private async refreshPrices(source: PriceSource): Promise<boolean> {
    try {
      const { latest, history } = await source.fetchPrices();
      const now = this.clock.now();
      await this.recordHistory([...history, ...latest]);
      for (const price of latest) {
        await this.upsert(this.prices, { commodity: price.commodity }, {
          kind: PriceKind.LiveSource,
          amount: price.amount,
          currency: price.currency,
          basis: price.basis,
          sourceName: price.sourceName,
          observedDate: price.observedDate,
          updatedDateTime: now,
          refreshFailedDateTime: null,
          setBy: null,
        });
      }
      return true;
    } catch (error) {
      this.logger.warn(`Price source ${source.id} failed; the last good price stays.`, error);
      await this.prices.updateMany({ commodity: { $in: [...source.commodities] }, kind: PriceKind.LiveSource }, { $set: { refreshFailedDateTime: this.clock.now() } });
      return false;
    }
  }

  /** Writes each period once: a repeat, or a second instance at the same moment, leaves the same points. */
  private async recordHistory(prices: readonly ReportedPrice[]): Promise<void> {
    for (const price of prices) {
      await this.upsert(
        this.observations,
        { commodity: price.commodity, kind: PriceKind.LiveSource, observedDate: price.observedDate },
        { amount: price.amount, currency: price.currency, sourceName: price.sourceName },
      );
    }
  }

  private async refreshRate(): Promise<boolean> {
    try {
      const reported = await this.rateSource.fetchRate();
      const ratio = parseRateRatio(reported.rateText);
      await this.upsert(this.rates, { from: reported.from, to: reported.to }, {
        numerator: ratio.numerator,
        denominator: ratio.denominator,
        rateText: reported.rateText,
        sourceName: reported.sourceName,
        sourceUpdatedDateTime: reported.sourceUpdatedDateTime,
        fetchedDateTime: this.clock.now(),
        refreshFailedDateTime: null,
      });
      return true;
    } catch (error) {
      this.logger.warn(`Exchange rate source ${this.rateSource.id} failed; the last good rate stays.`, error);
      await this.rates.updateMany({}, { $set: { refreshFailedDateTime: this.clock.now() } });
      return false;
    }
  }

  /** An upsert that survives two instances inserting the same row at the same moment. */
  private async upsert(model: { updateOne(filter: object, update: object, options: object): PromiseLike<unknown> }, filter: Record<string, unknown>, set: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await model.updateOne(filter, { $set: set }, { upsert: true });
        return;
      } catch (error) {
        if ((error as { code?: number })?.code !== DUPLICATE_KEY || attempt === 1) throw error;
      }
    }
  }
}
