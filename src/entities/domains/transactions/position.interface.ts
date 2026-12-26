import type { Types } from 'mongoose';
import type { Currency } from '../../../money/currency.js';

export interface IPosition {
  _id: Types.ObjectId;
  _transactionId: Types.ObjectId;
  _investorOrganizationId: Types.ObjectId;
  /** Copied from the investor; kept in step when it is renamed. */
  investorName: string;
  /** Capital deployed, in minor units of `currency` (R15). */
  capitalAmount: number;
  currency: Currency;
  archivedDateTime: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
