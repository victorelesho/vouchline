import type { MarketView } from './market-view.service.js';
import type { Types } from 'mongoose';
import { COMMODITY_REGISTRY } from '../../entities/domains/commodities/commodity-registry.js';
import type { Position } from '../../entities/domains/transactions/position.schema.js';
import type { Transaction } from '../../entities/domains/transactions/transaction.schema.js';
import { money, type Money } from '../../money/money.js';
import type { Volume } from '../../money/volume.js';
import type { InstalmentView, ScheduleView } from './schedule-views.js';
import type { RepaymentEntryView } from './repayment-views.js';
import { positionExposure, sumExposure, type Exposure, type PositionAmounts } from './exposure.js';

export type TransactionLean = Transaction & { _id: Types.ObjectId; __v: number; createdAt: Date };
export type PositionLean = Position & { _id: Types.ObjectId; __v: number; createdAt: Date };

export interface PositionView {
  _id: string;
  _transactionId: string;
  _investorOrganizationId: string;
  investorName: string;
  capital: Money;
  repaid: Money;
  outstanding: Money;
  archived: boolean;
  /** What the screen last read; sent back with a change so a clash is caught. */
  version: number;
}

export interface TransactionView {
  _id: string;
  _investeeOrganizationId: string;
  investeeName: string;
  activity: string;
  commodity: string;
  commodityName: string;
  startDate: Date;
  expectedVolume: Volume;
  /** Per tonne. */
  procurementPrice: Money;
  /** Per tonne. */
  projectedSellingPrice: Money;
  shortfallThresholdBasisPoints: number;
  status: string;
  archived: boolean;
  version: number;
  createdAt: Date;
  /** Calculated from the live positions (R16, R19). */
  totals: Exposure;
  positionCount: number;
}

/** A position with its own repayment instalments and repayment ledger. */
export interface PositionDetailView extends PositionView {
  instalments: InstalmentView[];
  /** Repayments and reversals on this position, in the order entered (R18). */
  repayments: RepaymentEntryView[];
}

export interface TransactionDetailView extends TransactionView, ScheduleView {
  /** The commodity's market price and what it means for this transaction (README sec. 5). */
  market: MarketView;
  positions: PositionDetailView[];
}

/** Net repaid amount per position id, in minor units (repayments minus reversals). Absent means zero. */
export type RepaidByPosition = ReadonlyMap<string, number>;

export const repaidOf = (repaid: RepaidByPosition, position: PositionLean): number =>
  repaid.get(position._id.toHexString()) ?? 0;

/** R16: a position's capital and what has come back, as money. */
export function amountsOf(position: PositionLean, repaid: RepaidByPosition): PositionAmounts {
  return {
    capital: money(position.capitalAmount, position.currency),
    repaid: money(repaidOf(repaid, position), position.currency),
  };
}

export function toPositionView(position: PositionLean, repaid: RepaidByPosition): PositionView {
  const amounts = amountsOf(position, repaid);
  const { outstanding } = positionExposure(amounts);
  return {
    _id: position._id.toHexString(),
    _transactionId: position._transactionId.toHexString(),
    _investorOrganizationId: position._investorOrganizationId.toHexString(),
    investorName: position.investorName,
    capital: amounts.capital,
    repaid: amounts.repaid,
    outstanding,
    archived: position.archivedDateTime !== null,
    version: position.__v,
  };
}

export function toTransactionView(
  transaction: TransactionLean,
  livePositions: readonly PositionLean[],
  repaid: RepaidByPosition,
): TransactionView {
  return {
    _id: transaction._id.toHexString(),
    _investeeOrganizationId: transaction._investeeOrganizationId.toHexString(),
    investeeName: transaction.investeeName,
    activity: transaction.activity,
    commodity: transaction.commodity,
    commodityName: COMMODITY_REGISTRY[transaction.commodity].name,
    startDate: transaction.startDate,
    expectedVolume: { quantity: transaction.expectedVolumeQuantity, unit: transaction.volumeUnit },
    procurementPrice: money(transaction.procurementPriceAmount, transaction.currency),
    projectedSellingPrice: money(transaction.projectedSellingPriceAmount, transaction.currency),
    shortfallThresholdBasisPoints: transaction.shortfallThresholdBasisPoints,
    status: transaction.status,
    archived: transaction.archivedDateTime !== null,
    version: transaction.__v,
    createdAt: transaction.createdAt,
    totals: sumExposure(
      livePositions.map((position) => amountsOf(position, repaid)),
      transaction.currency,
    ),
    positionCount: livePositions.length,
  };
}

/** A position with everything that belongs to it: its instalments (R23) and its repayment ledger (R18). */
export function toPositionDetailView(
  position: PositionLean,
  repaid: RepaidByPosition,
  instalments: ReadonlyMap<string, InstalmentView[]>,
  ledger: ReadonlyMap<string, RepaymentEntryView[]>,
): PositionDetailView {
  const key = position._id.toHexString();
  return {
    ...toPositionView(position, repaid),
    instalments: instalments.get(key) ?? [],
    repayments: ledger.get(key) ?? [],
  };
}
