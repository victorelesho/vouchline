import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { CommodityPrice, type CommodityPriceDocument } from '../../entities/domains/prices/commodity-price.schema.js';
import { CommodityReferencePrice, type CommodityReferencePriceDocument } from '../../entities/domains/prices/commodity-reference-price.schema.js';
import { PriceObservation, type PriceObservationDocument } from '../../entities/domains/prices/price-observation.schema.js';
import { ExchangeRate, type ExchangeRateDocument } from '../../entities/domains/prices/exchange-rate.schema.js';
import { PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import { parseRateRatio } from '../../money/exchange-rate.js';
import { AppLogger } from '../../logging/app-logger.service.js';
import { ClockService } from '../../time/clock.service.js';
import { upsertOnce } from './upsert-once.js';
import { EXCHANGE_RATE_SOURCE, PRICE_SOURCES, type ExchangeRateSource, type PriceSource, type ReportedPrice } from './sources/price-source.js';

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
    @InjectModel(CommodityReferencePrice.name) private readonly referencePrices: Model<CommodityReferencePriceDocument>,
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
    if (source.role === 'cross-check') return this.refreshCrossCheck(source);
    try {
      const { latest, history } = await source.fetchPrices();
      const now = this.clock.now();
      await this.recordHistory([...history, ...latest]);
      for (const price of latest) {
        await upsertOnce(this.prices, { commodity: price.commodity }, {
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

  /** A second source: its latest price is kept beside the main one for comparison, and nothing else changes. */
  private async refreshCrossCheck(source: PriceSource): Promise<boolean> {
    try {
      const { latest } = await source.fetchPrices();
      const now = this.clock.now();
      for (const price of latest) {
        await upsertOnce(this.referencePrices, { commodity: price.commodity, sourceName: price.sourceName }, {
          amount: price.amount,
          currency: price.currency,
          basis: price.basis,
          observedDate: price.observedDate,
          updatedDateTime: now,
          refreshFailedDateTime: null,
        });
      }
      return true;
    } catch (error) {
      this.logger.warn(`Cross-check source ${source.id} failed; the last good value stays.`, error);
      await this.referencePrices.updateMany({ commodity: { $in: [...source.commodities] } }, { $set: { refreshFailedDateTime: this.clock.now() } });
      return false;
    }
  }

  /** Writes each period once: a repeat, or a second instance at the same moment, leaves the same points. */
  private async recordHistory(prices: readonly ReportedPrice[]): Promise<void> {
    for (const price of prices) {
      await upsertOnce(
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
      await upsertOnce(this.rates, { from: reported.from, to: reported.to }, {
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
}
