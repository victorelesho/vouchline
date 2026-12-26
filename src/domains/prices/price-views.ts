import type { Types } from 'mongoose';
import { Commodity } from '../../entities/domains/commodities/commodity.enum.js';
import { COMMODITY_REGISTRY } from '../../entities/domains/commodities/commodity-registry.js';
import type { CommodityPrice } from '../../entities/domains/prices/commodity-price.schema.js';
import type { PriceObservation } from '../../entities/domains/prices/price-observation.schema.js';
import type { ExchangeRate } from '../../entities/domains/prices/exchange-rate.schema.js';
import { PRICE_KIND_LABEL, PriceKind } from '../../entities/domains/prices/price-kind.enum.js';
import { Currency } from '../../money/currency.js';
import { convertMoney } from '../../money/exchange-rate.js';
import { differenceOf, money, ratioInBasisPoints, type Difference, type Money } from '../../money/money.js';
import type { CommodityReferencePrice } from '../../entities/domains/prices/commodity-reference-price.schema.js';
import { PriceStatus, statusOfPrice, statusOfRate } from './price-policy.js';

export type CommodityPriceLean = CommodityPrice & { _id: Types.ObjectId; __v: number; createdAt: Date };
export type ExchangeRateLean = ExchangeRate & { _id: Types.ObjectId; __v: number; createdAt: Date };

/** The rate behind a converted price, shown beside it (README sec. 5). */
export interface RateView {
  from: Currency;
  to: Currency;
  /** As the source wrote it, for example "1520.31". */
  rateText: string;
  sourceName: string;
  sourceUpdatedDateTime: Date;
  fetchedDateTime: Date;
  status: PriceStatus;
}

/** One point of the price history chart: a period and the price per tonne for it. */
export interface PricePoint {
  /** A calendar date: the first day of the month for a monthly price, the day it was set for a manual one. */
  observedDate: Date;
  price: Money;
  kind: PriceKind;
  label: string;
}

export type PriceObservationLean = PriceObservation & { _id: Types.ObjectId };

export function toPricePoint(observation: PriceObservationLean): PricePoint {
  return { observedDate: observation.observedDate, price: money(observation.amount, observation.currency), kind: observation.kind, label: PRICE_KIND_LABEL[observation.kind] };
}

export type CommodityReferencePriceLean = CommodityReferencePrice & { _id: Types.ObjectId };

/** What a second source reports, shown beside the price Vouchline uses (README sec. 5). For comparison only. */
export interface CrossCheckView {
  sourceName: string;
  basis: string;
  price: Money;
  /** A calendar date: the first day of the month this source's price is for. */
  observedDate: Date;
  updatedDateTime: Date;
  status: PriceStatus;
  /** This source against the price in use, in the same currency: the size, which way, and the size as basis points of the price in use. Null when they cannot be compared. */
  difference: (Difference & { basisPoints: number }) | null;
}

/** A commodity's price as every screen shows it (README R28 to R31). */
export interface MarketPriceView {
  commodity: Commodity;
  commodityName: string;
  status: PriceStatus;
  kind: PriceKind | null;
  /** `LIVE SOURCE`, `MANUAL` or `SIMULATED` (R29). Null only while unavailable. */
  label: string | null;
  /** Per tonne, in the currency the source quotes. Null while unavailable: never zero (R30). */
  price: Money | null;
  basis: string | null;
  sourceName: string | null;
  /** A calendar date: the first day of the month a monthly price is for. */
  observedDate: Date | null;
  updatedDateTime: Date | null;
  /** The same price in naira, when the source quotes another currency. It is an estimate and carries its rate. */
  estimate: { price: Money; rate: RateView } | null;
  /** True when this person's organization may set it: only commodities with no live source. */
  settable: boolean;
  /** The recent history, oldest first, for the chart. Empty until there is any. */
  history: PricePoint[];
  /** A second source's price for comparison, when there is one. Never used for margins or alerts. */
  crossCheck: CrossCheckView | null;
}

export function toCrossCheckView(reference: CommodityReferencePriceLean, used: Money | null, today: Date): CrossCheckView {
  const price = money(reference.amount, reference.currency);
  const comparable = used && used.currency === price.currency;
  const difference = comparable ? differenceOf(price, used) : null;
  return {
    sourceName: reference.sourceName,
    basis: reference.basis,
    price,
    observedDate: reference.observedDate,
    updatedDateTime: reference.updatedDateTime,
    status: statusOfPrice({ kind: PriceKind.LiveSource, observedDate: reference.observedDate, updatedDateTime: reference.updatedDateTime, refreshFailedDateTime: reference.refreshFailedDateTime }, today),
    difference: comparable && difference ? { ...difference, basisPoints: ratioInBasisPoints(difference.amount, used) } : null,
  };
}

export function toRateView(rate: ExchangeRateLean, now: Date): RateView {
  return {
    from: rate.from,
    to: rate.to,
    rateText: rate.rateText,
    sourceName: rate.sourceName,
    sourceUpdatedDateTime: rate.sourceUpdatedDateTime,
    fetchedDateTime: rate.fetchedDateTime,
    status: statusOfRate(rate, now),
  };
}

export function toMarketPriceView(
  commodity: Commodity,
  price: CommodityPriceLean | null,
  rate: ExchangeRateLean | null,
  today: Date,
  now: Date,
  history: PricePoint[] = [],
  reference: CommodityReferencePriceLean | null = null,
): MarketPriceView {
  const base = {
    commodity,
    commodityName: COMMODITY_REGISTRY[commodity].name,
    settable: !COMMODITY_REGISTRY[commodity].livePrice,
    history,
    crossCheck: reference ? toCrossCheckView(reference, price ? money(price.amount, price.currency) : null, today) : null,
  };
  if (!price) {
    return { ...base, status: PriceStatus.Unavailable, kind: null, label: null, price: null, basis: null, sourceName: null, observedDate: null, updatedDateTime: null, estimate: null };
  }
  const quoted = money(price.amount, price.currency);
  let estimate: MarketPriceView['estimate'] = null;
  if (price.currency !== Currency.Ngn && rate && rate.from === price.currency && rate.to === Currency.Ngn) {
    estimate = { price: convertMoney(quoted, rate, Currency.Ngn), rate: toRateView(rate, now) };
  }
  return {
    ...base,
    status: statusOfPrice(price, today),
    kind: price.kind,
    label: PRICE_KIND_LABEL[price.kind],
    price: quoted,
    basis: price.basis,
    sourceName: price.sourceName,
    observedDate: price.observedDate,
    updatedDateTime: price.updatedDateTime,
    estimate,
  };
}

/** The naira value of a price per tonne: its own when quoted in naira, otherwise the estimate. Null when it cannot be worked out. */
export function nairaPerTonne(view: MarketPriceView): Money | null {
  if (!view.price) return null;
  return view.price.currency === Currency.Ngn ? view.price : (view.estimate?.price ?? null);
}
