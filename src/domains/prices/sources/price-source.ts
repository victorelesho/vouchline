import type { Commodity } from '../../../entities/domains/commodities/commodity.enum.js';
import type { Currency } from '../../../money/currency.js';

/** A price as a source reports it, already in our own names and units (CLAUDE.md sec. 5.3). */
export interface ReportedPrice {
  commodity: Commodity;
  /** Minor units of `currency` per tonne. */
  amount: number;
  currency: Currency;
  /** A calendar date: the first day of the month a monthly price is for. */
  observedDate: Date;
  basis: string;
  sourceName: string;
}

/** What one fetch brings: the current price of each commodity, and earlier periods for the history chart. */
export interface PriceFetch {
  latest: ReportedPrice[];
  /** Earlier periods, oldest first. May include the latest. */
  history: ReportedPrice[];
}

/** A source of commodity prices. Each source is its own adapter; the refresh flow does not know which. */
export interface PriceSource {
  readonly id: string;
  /** The commodities this source keeps current. */
  readonly commodities: readonly Commodity[];
  /**
   * A `cross-check` source is kept beside the price Vouchline uses, for comparison only: it never sets the price,
   * its history, margins or alerts. A source with no role is the one that sets the price.
   */
  readonly role?: 'cross-check';
  fetchPrices(): Promise<PriceFetch>;
}

export interface ReportedRate {
  from: Currency;
  to: Currency;
  /** The rate as the source wrote it, such as "1520.31". */
  rateText: string;
  sourceName: string;
  sourceUpdatedDateTime: Date;
}

export interface ExchangeRateSource {
  readonly id: string;
  fetchRate(): Promise<ReportedRate>;
}

export const PRICE_SOURCES = Symbol('PRICE_SOURCES');
export const EXCHANGE_RATE_SOURCE = Symbol('EXCHANGE_RATE_SOURCE');
