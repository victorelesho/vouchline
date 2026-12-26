import type { CommodityPrice } from '../../entities/domains/prices/commodity-price.schema.js';
import { PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import type { ExchangeRate } from '../../entities/domains/prices/exchange-rate.schema.js';

export enum PriceStatus {
  Current = 'CURRENT',
  /** The last good price, shown marked outdated (R30). */
  Outdated = 'OUTDATED',
  /** There has never been a price. Never shown as zero (R30). */
  Unavailable = 'UNAVAILABLE',
}

/** The monthly Pink Sheet is published in the first days of a month. After this day its previous month is expected. */
export const MONTHLY_PUBLICATION_DAY = 5;

/** A daily exchange rate is outdated when the source's own time is older than this. One missed day is allowed. */
export const EXCHANGE_RATE_MAX_AGE_HOURS = 48;
const MS_PER_HOUR = 3_600_000;

/**
 * The month a monthly source should have published by `today` (a calendar date): the previous month once the
 * publication day has passed, the month before that until then. Returned as the first day of that month.
 * A monthly price is outdated only when a newer month should have been published (README sec. 5).
 */
export function expectedMonthlyPeriod(today: Date): Date {
  const monthsBack = today.getUTCDate() > MONTHLY_PUBLICATION_DAY ? 1 : 2;
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - monthsBack, 1));
}

type PriceFacts = Pick<CommodityPrice, 'kind' | 'observedDate' | 'updatedDateTime' | 'refreshFailedDateTime'>;

/** R30: a price whose refresh failed since it was last set, or whose month is out of date, is outdated. */
export function statusOfPrice(price: PriceFacts, today: Date): PriceStatus {
  if (price.kind !== PriceKind.LiveSource) return PriceStatus.Current;
  if (price.refreshFailedDateTime && price.refreshFailedDateTime.getTime() > price.updatedDateTime.getTime()) return PriceStatus.Outdated;
  if (price.observedDate && price.observedDate.getTime() < expectedMonthlyPeriod(today).getTime()) return PriceStatus.Outdated;
  return PriceStatus.Current;
}

type RateFacts = Pick<ExchangeRate, 'sourceUpdatedDateTime' | 'fetchedDateTime' | 'refreshFailedDateTime'>;

export function statusOfRate(rate: RateFacts, now: Date): PriceStatus {
  if (rate.refreshFailedDateTime && rate.refreshFailedDateTime.getTime() > rate.fetchedDateTime.getTime()) return PriceStatus.Outdated;
  return now.getTime() - rate.sourceUpdatedDateTime.getTime() > EXCHANGE_RATE_MAX_AGE_HOURS * MS_PER_HOUR ? PriceStatus.Outdated : PriceStatus.Current;
}
