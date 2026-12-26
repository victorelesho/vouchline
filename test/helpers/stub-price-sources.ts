import { Commodity } from '../../src/entities/domains/commodities/commodity.enum.js';
import type {
  ExchangeRateSource,
  PriceFetch,
  PriceSource,
  ReportedPrice,
  ReportedRate,
} from '../../src/domains/prices/sources/price-source.js';

/** A price source the test controls. Nothing here reaches the network. */
export class StubPriceSource implements PriceSource {
  readonly id: string = 'stub-prices';
  readonly commodities = [Commodity.Soybeans] as const;
  /** What the next fetch gives. Null makes it fail, like a source that is down. */
  next: ReportedPrice[] | null = null;
  /** Earlier periods the next fetch also reports. */
  history: ReportedPrice[] = [];
  calls = 0;
  async fetchPrices(): Promise<PriceFetch> {
    this.calls += 1;
    if (!this.next) throw new Error('The stub source is down.');
    return { latest: this.next, history: this.history };
  }
}

export class StubRateSource implements ExchangeRateSource {
  readonly id = 'stub-rate';
  next: ReportedRate | null = null;
  calls = 0;
  async fetchRate(): Promise<ReportedRate> {
    this.calls += 1;
    if (!this.next) throw new Error('The stub rate source is down.');
    return this.next;
  }
}

/** A second source the test controls: its price is kept beside the main one, for comparison only. */
export class StubCrossCheckSource extends StubPriceSource {
  override readonly id = 'stub-cross-check';
  readonly role = 'cross-check' as const;
}
