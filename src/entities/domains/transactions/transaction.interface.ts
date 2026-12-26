import type { Types } from 'mongoose';
import type { Currency } from '../../../money/currency.js';
import type { VolumeUnit } from '../../../money/volume.js';
import type { Commodity } from '../commodities/commodity.enum.js';
import type { TransactionStatus } from './transaction-status.enum.js';

export interface ITransaction {
  _id: Types.ObjectId;
  /** The investee that owns the underlying records (R2). */
  _investeeOrganizationId: Types.ObjectId;
  /** Copied from the investee; kept in step when it is renamed. */
  investeeName: string;
  activity: string;
  commodity: Commodity;
  /** A calendar date: 00:00:00.000Z. */
  startDate: Date;
  /** Whole kilograms. */
  expectedVolumeQuantity: number;
  volumeUnit: VolumeUnit;
  /** Per tonne, in minor units of `currency`. */
  procurementPriceAmount: number;
  projectedSellingPriceAmount: number;
  currency: Currency;
  /** Basis points; 1000 is 10% (R21). */
  shortfallThresholdBasisPoints: number;
  status: TransactionStatus;
  archivedDateTime: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
